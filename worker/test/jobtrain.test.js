// Run with: npm test (from worker/)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseJobtrainCards, extractJobtrainJobIds, extractJobtrainUrl } from "../parser.js";

// Catches: Jobtrain changing its card markup (the scraper would silently store
// nothing or wrong fields), and UK dates being read US-style (11/01 -> 1 Nov).
test("parses Jobtrain Load More cards into job rows", () => {
    const html = readFileSync(new URL("./fixtures/jobtrain-cards.html", import.meta.url), "utf8");
    const { jobs, totalMatches } = parseJobtrainCards(html);

    assert.equal(totalMatches, 84);
    assert.equal(jobs.length, 2);
    assert.deepEqual(
        { ...jobs[0], scraped_at: undefined },
        {
            jobtrain_id: "36093",
            title: "Assistant Manager - Licensing & Enablement (Enforcement & Intelligence Division)",
            employer: "Isle of Man Financial Services Authority",
            location: "Finch Hill House (Isle of Man Financial Services Authority)",
            salary_text: "£33,000 - £43,500",
            salary_min: 33000,
            salary_max: 43500,
            salary_type: "annual",
            job_type: "Permanent",
            closing_date: "2027-01-11",
            hours_option: "37",
            hours_type: null,
            source_url: "https://www.jobtrain.co.uk/iomgovjobs/Job/JobDetail?JobId=36093",
            guid: "jobtrain-36093",
            scraped_at: undefined,
        }
    );
    assert.equal(jobs[1].hours_type, "full-time");
    assert.equal(jobs[1].closing_date, "2026-12-24");
});

// Catches: duplicates between sources. gov.im adverts link to Jobtrain with a
// different URL shape (displayjob.aspx?jobid=N) and also link the vacancies index.
test("finds the Jobtrain job a gov.im advert links to", () => {
    const govimDescription =
        "Apply at https://www.jobtrain.co.uk/iomgovjobs/vacancies.aspx or see " +
        "https://www.jobtrain.co.uk/iomgovjobs/displayjob.aspx?jobid=36054.";

    assert.deepEqual(extractJobtrainJobIds(govimDescription), ["36054"]);
    assert.equal(
        extractJobtrainUrl(govimDescription),
        "https://www.jobtrain.co.uk/iomgovjobs/displayjob.aspx?jobid=36054"
    );
});

// Catches: duplicates when a gov.im advert links only to Jobtrain's vacancies page
// (no job ID), including gov.im's 50-character listing titles, without merging
// different jobs that share a title in another department.
test("matches gov.im duplicates by title and department", async () => {
    const { findTitleDuplicates } = await import("../parser.js");
    const jobtrain = [
        { jobtrain_id: "1", title: "Senior Nurse - Neonatal Services", employer: "Manx Care" },
        { jobtrain_id: "2", title: "Senior Education Support Officer - Cover Supervisor - St Ninian's High School", employer: "Department of Education, Sport and Culture" },
        { jobtrain_id: "3", title: "Administrative Officer", employer: "Treasury" },
    ];
    const govim = [
        { title: "Senior Nurse - Neonatal Services", employer: "Manx Care", additional_info: '{"title":"Senior Nurse - Neonatal Services"}' },
        { title: "Senior Education Support Officer - Cover Superviso", employer: "Department of Education, Sport and Culture", additional_info: null },
        { title: "Administrative Officer", employer: "Cabinet Office", additional_info: null },
    ];
    assert.deepEqual([...findTitleDuplicates(jobtrain, govim)].sort(), ["1", "2"]);
});
