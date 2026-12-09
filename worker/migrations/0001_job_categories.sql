-- Multiple categories per job, filled by the LLM categoriser for jobs whose
-- source gives no classification (currently Jobtrain).
-- Run once, before deploying the code that uses these columns:
--   npx wrangler d1 execute iom-jobs --remote --file=./migrations/0001_job_categories.sql
ALTER TABLE jobs ADD COLUMN categories TEXT;        -- pipe-delimited, e.g. "|HEALTHCARE|NURSING|"
ALTER TABLE jobs ADD COLUMN categorised_at DATETIME; -- set once a job has been categorised
