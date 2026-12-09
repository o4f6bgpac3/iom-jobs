import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCategoriserResponse } from "../categoriser.js";

// Catches: LLM output reaching the database unchecked. Invented categories would
// create filter values nobody can select, and stray ids could tag the wrong job.
test("keeps only known categories for the jobs asked about", () => {
    const reply = 'Here you go:\n```json\n{"12": ["nursing", "HEALTHCARE", "MADE UP", "HEALTHCARE", "MANAGEMENT", "OTHER PROFESSIONS"], "13": ["NOT A CATEGORY"], "99": ["HEALTHCARE"]}\n```';
    const result = parseCategoriserResponse(reply, [12, 13]);

    assert.deepEqual([...result.entries()], [[12, ["NURSING", "HEALTHCARE", "MANAGEMENT"]]]);
    assert.equal(parseCategoriserResponse("not json", [12]).size, 0);
});
