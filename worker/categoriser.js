// LLM categoriser: assigns categories to jobs whose source gives none (currently Jobtrain).
//
// Each job is sent to the LLM once: rows are stamped with categorised_at and never
// picked again. It runs after enrichment, so most jobs have a description by then.

import { generateStructured } from "./llm.js";

// Canonical categories: gov.im's classifications, so filtering works across sources.
// Keep in sync with CLASSIFICATIONS in app/filters.js.
export const JOB_CATEGORIES = [
    "BEAUTY",
    "BRICKLAYER",
    "CLEANING SERVICES",
    "CONSTRUCTION: OTHER SKILLED",
    "CONSTRUCTION: UNSKILLED",
    "CONSULTANT (BUSINESS / LEGAL)",
    "CULTURAL & SPORT OCCUPATIONS",
    "CUSTOMER SERVICE OCCUPATIONS",
    "DRIVER: HGV, PSV ETC",
    "DRIVER: OTHER",
    "EDUCATION / TEACHING / NURSERY",
    "ELECTRICIAN",
    "ENGINEERING: SKILLED",
    "ENGINEERING: UNSKILLED",
    "FARMING / AGRICULTURE / FISHERIES",
    "FINANCE & ACCOUNTANCY",
    "FLOORING / TILING",
    "GARDENER / LANDSCAPER",
    "GLAZIER",
    "GROUNDWORK / PLANT OPERATOR",
    "HEALTHCARE",
    "HOTEL / CATERER / BAR WORK",
    "INFORMATION TECHNOLOGY",
    "INSURANCE / BANKING ADMIN",
    "IS / TELECOMMUNICATIONS",
    "JOINER",
    "MANAGEMENT",
    "MECHANIC",
    "NURSING",
    "OTHER ADMIN / CLERICAL",
    "OTHER ELEMENTARY SERVICES OCCUPATIONS",
    "OTHER PROFESSIONS",
    "PAINTER & DECORATOR",
    "PLASTERER",
    "PLUMBER",
    "PRODUCTION / ASSEMBLY OPERATIVE",
    "PROTECTIVE SERVICE OCCUPATIONS",
    "RETAIL / SALES / WHOLESALE / BUYER",
    "ROOFER",
    "SCAFFOLDER",
    "SCIENTIFIC / CHEMIST",
    "TEXTILES & PAINTING",
    "WELDER",
];

const MAX_CATEGORIES_PER_JOB = 3;
const BATCH_SIZE = 10;
const MAX_JOBS_PER_RUN = 40;
const DESCRIPTION_CHARS = 1200;

const SYSTEM_PROMPT = `You categorise Isle of Man public sector job adverts.

Allowed categories (use these exact strings, nothing else):
${JOB_CATEGORIES.map(c => `- ${c}`).join("\n")}

For each job, choose 1 to ${MAX_CATEGORIES_PER_JOB} categories that a job seeker filtering by category would expect it under.
Put the single best fit first. Only add more when the job genuinely belongs in them
(e.g. a ward sister is NURSING and HEALTHCARE; a school caretaker is CLEANING SERVICES and EDUCATION / TEACHING / NURSERY).
Use OTHER PROFESSIONS only when nothing more specific fits.

Reply with JSON only, no commentary: an object mapping each job id to an array of categories,
e.g. {"12": ["NURSING", "HEALTHCARE"], "15": ["FINANCE & ACCOUNTANCY"]}`;

/**
 * Format the "|A|B|" storage form
 */
export function formatCategories(categories) {
    return categories.length ? `|${categories.join("|")}|` : null;
}

/**
 * Build the user prompt for a batch of jobs
 */
export function buildCategoriserPrompt(jobs) {
    return jobs.map(job => {
        const desc = (job.description || "").replace(/\s+/g, " ").slice(0, DESCRIPTION_CHARS);
        return [
            `Job id: ${job.id}`,
            `Title: ${job.title}`,
            job.employer ? `Department: ${job.employer}` : null,
            desc ? `Description: ${desc}` : null,
        ].filter(Boolean).join("\n");
    }).join("\n\n---\n\n");
}

/**
 * Parse and validate the LLM reply.
 * Unknown ids and categories outside JOB_CATEGORIES are dropped.
 * @returns {Map<number, string[]>} job id -> categories (only jobs with at least one valid category)
 */
export function parseCategoriserResponse(text, jobIds) {
    const result = new Map();
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start === -1 || end <= start) return result;

    let data;
    try {
        data = JSON.parse(text.slice(start, end + 1));
    } catch {
        return result;
    }

    const allowed = new Set(JOB_CATEGORIES);
    const wanted = new Set(jobIds.map(Number));
    for (const [key, value] of Object.entries(data)) {
        const id = Number(key);
        if (!wanted.has(id) || !Array.isArray(value)) continue;
        const cats = [...new Set(value.map(v => String(v).trim().toUpperCase()).filter(v => allowed.has(v)))]
            .slice(0, MAX_CATEGORIES_PER_JOB);
        if (cats.length) result.set(id, cats);
    }
    return result;
}

/**
 * Categorise active jobs that have no classification and haven't been categorised yet.
 * Waits for a description (filled by enrichment) unless the job is 2+ days old.
 * @returns {{ attempted: number, categorised: number, skipped?: string, error?: string }}
 */
export async function categoriseJobs(env) {
    if (!env.LLM_API_KEY) {
        return { attempted: 0, categorised: 0, skipped: "LLM_API_KEY not set" };
    }

    const pending = await env.DB.prepare(`
        SELECT id, title, employer, description FROM jobs
        WHERE is_active = 1
          AND classification IS NULL
          AND categorised_at IS NULL
          AND (description IS NOT NULL OR scraped_at < datetime('now', '-2 days'))
        ORDER BY id
        LIMIT ?
    `).bind(MAX_JOBS_PER_RUN).all();

    const jobs = pending.results || [];
    let categorised = 0;
    let attempted = 0;

    for (let i = 0; i < jobs.length; i += BATCH_SIZE) {
        const batch = jobs.slice(i, i + BATCH_SIZE);
        attempted += batch.length;

        let reply;
        try {
            reply = await generateStructured(SYSTEM_PROMPT, buildCategoriserPrompt(batch), env, "CATEGORISE");
        } catch (error) {
            // Quota, rate limit, outage: leave the jobs pending for the next run
            console.error(`Categoriser LLM call failed: ${error.message}`);
            return { attempted, categorised, error: error.message };
        }

        const assigned = parseCategoriserResponse(reply, batch.map(j => j.id));
        if (assigned.size === 0) {
            // Unusable reply: leave the batch pending rather than stamping it
            console.error(`Categoriser got no usable categories for batch starting at job ${batch[0].id}`);
            continue;
        }

        for (const job of batch) {
            const cats = assigned.get(job.id) || [];
            // Stamp every job in a usable batch so none is sent again; one the
            // model skipped stays uncategorised (shown under "Other").
            await env.DB.prepare(`
                UPDATE jobs SET
                    classification = COALESCE(classification, ?),
                    categories = ?,
                    categorised_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).bind(cats[0] || null, formatCategories(cats), job.id).run();
            if (cats.length) categorised++;
        }
    }

    console.log(`Categorised ${categorised}/${attempted} jobs`);
    return { attempted, categorised };
}
