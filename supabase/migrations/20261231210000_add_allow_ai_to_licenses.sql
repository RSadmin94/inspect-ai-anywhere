-- analyze-photo and verify-license read licenses.allow_ai, but no migration created it.

-- Rows that already exist keep the AI access they had before (true)...
ALTER TABLE public.licenses
  ADD COLUMN IF NOT EXISTS allow_ai boolean DEFAULT true;

-- (only matters if the column was once added by hand and left empty: not granted)
UPDATE public.licenses SET allow_ai = false WHERE allow_ai IS NULL;

-- ...new rows get AI only when it is granted on purpose.
ALTER TABLE public.licenses
  ALTER COLUMN allow_ai SET DEFAULT false,
  ALTER COLUMN allow_ai SET NOT NULL;

-- The QA/demo keys seeded in 20260207065156 are readable in the repository,
-- so they must not be able to spend AI credits.
UPDATE public.licenses
SET allow_ai = false
WHERE product_id = 'inspectai_pro'
  AND email IN ('qa1@test.com', 'qa2@test.com', 'demo@365globalsolutions.com');

COMMENT ON COLUMN public.licenses.allow_ai IS
  'AI photo analysis is allowed only when true. Defaults to false for new keys.';
