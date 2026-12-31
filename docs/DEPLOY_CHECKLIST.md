# Deploy checklist: InspectAI backend

For the paused Supabase project **`mgrmurivoysmwqhmmpfj`** ("365 InspectAI Pro"), the backend the Netlify site uses.

**[R]** = Roderick only. **[C]** = Claude (or whoever holds the Supabase login).

Rules
- Every command names the project. `supabase/config.toml` points at the *other* (Lovable) project, so never run one without `--remote=mgrmurivoysmwqhmmpfj`.
- Never paste a key, token or password into chat or into this repo.
- Stop at the first step that does not give the expected result.

## Why this order

The project comes back with the **old** photo function (v28). That version answers "no defect" when the AI fails, and it does not check licenses. The new photo function is therefore deployed first. Until the migration runs it answers "unavailable" (503), which is safe.

## A. Before the restore

1. **[R]** Confirm `LOVABLE_API_KEY` can be obtained for a project outside Lovable. *This is not confirmed: Lovable's docs say it creates and manages the key per project, and do not say it can be copied out. If it cannot, stop here. The code then needs a different AI provider key, which is a code change.*
2. **[C]** On the approved branch: `npm ci && npm test && npm run build`. All must pass.
3. **[R]** Merge the pull request. If Netlify auto-deploys `main`, this publishes the app. The new app is safe to publish first: it refuses the old function's made-up results.

## B. Restore and close the unsafe window

4. **[R]** Restore the project: Supabase dashboard → 365 InspectAI Pro → Restore. Wait until it shows Active. *(With a suitable access token, Claude can do this through the Management API once Roderick says go.)*
5. **[C]** Immediately deploy the photo function:
   ```
   npx supabase@3.8.0 functions deploy analyze-photo --remote=mgrmurivoysmwqhmmpfj --use-api --no-verify-jwt
   ```

## C. Database

6. **[C]** Look before changing anything:
   ```
   npx supabase@3.8.0 migration list --remote=mgrmurivoysmwqhmmpfj
   npx supabase@3.8.0 db push --dry-run --remote=mgrmurivoysmwqhmmpfj
   ```
   Expected: only `20261231210000_add_allow_ai_to_licenses` is pending. If more are listed, or it reports a history mismatch, **stop**. This project's history has never been compared with the repo, and forcing it could change customer data.
7. **[C]** Confirm there is a backup from after the restore (dashboard → Database → Backups).
8. **[C]** Apply it: same command without `--dry-run`. If it asks for a database password, **[R]** enters it.
9. **[C]** Check in the SQL editor. Real customers should be `true`; the three QA/demo rows should be `false`:
   ```sql
   select product_id, is_active, allow_ai, count(*) from public.licenses group by 1, 2, 3;
   ```
   From now on a new key has **no AI** unless it is created with `allow_ai = true`.

## D. Secrets

| Secret | Needed by | Status on Dec 31, 2026 |
|---|---|---|
| `LOVABLE_API_KEY` | analyze-photo | **Missing. Must be added.** |
| `SUPABASE_URL` | both | Present (automatic) |
| `SUPABASE_SERVICE_ROLE_KEY` | both | Present (automatic) |
| `AI_VISION_MODEL` | analyze-photo | Optional. Overrides the model in `supabase/functions/_shared/aiConfig.ts` |
| `GEMINI_API_KEY` | nothing in this repo | Present, used by v28 only. Remove after step 16 passes |

10. **[R]** Add `LOVABLE_API_KEY`: dashboard → Edge Functions → Secrets.
11. **[C]** Confirm the name is listed: `npx supabase@3.8.0 secrets list --remote=mgrmurivoysmwqhmmpfj`

## E. License function

12. **[C]** `npx supabase@3.8.0 functions deploy verify-license --remote=mgrmurivoysmwqhmmpfj --use-api --no-verify-jwt`

Do not use `--prune`. It would delete `rewrite-finding`, which is deployed but is not in this repo. Decide separately whether to keep it.

## F. Verification: the five Dec 31 checks

For checks 3 to 5, create a private test key in the SQL editor with a random value that is never written down in the repo, `product_id = 'inspectai-pro'`, `allow_ai = true`, and `expires_at` one day ahead. Do not use the QA/demo keys from the migrations.

13. **Check 1, function list.** `functions list` shows new versions of `analyze-photo` and `verify-license`, both active.
14. **Check 2, drift.** Download `analyze-photo` and `verify-license` into an empty folder with `functions download <name> --remote=mgrmurivoysmwqhmmpfj --use-api` and compare with the repo. They match, and a search for `noDefectResult` and `gemini-1.5` finds nothing.
15. **Check 3, fake key.** Call `analyze-photo` with a small image and a made-up key. Expected: **403**, `code: "license_denied"`. A 503 means the migration or a secret is missing.
16. **Check 4, real AI call.** With the private key, send two photos in the app: one with an obvious defect, one of a clean wall. Expected: 200 with a finding that describes the actual defect, and a sensible answer for the clean wall. Then prove failure is visible: set `AI_VISION_MODEL` to `google/does-not-exist`, send a photo, and expect an error status with `status: "unavailable"`, "Analysis failed" in the app, and **"Not Fully Assessed"** in the PDF. Remove `AI_VISION_MODEL` and confirm a photo works again.
17. **Check 5, verify-license.** With the private key: `valid: true, allowAI: true`. Then each of these in turn:
    - `allow_ai = false` → `valid: true, allowAI: false`, and `analyze-photo` answers 403
    - `product_id = 'other'` → `valid: false`
    - `expires_at` in the past → `valid: false`
    - made-up key → `valid: false, allowAI: false`
18. **[C]** Delete the private key and its row in `license_devices`.

## If something goes wrong

- Photo analysis misbehaves: remove `LOVABLE_API_KEY`. Every photo then reports "unavailable". **Do not redeploy v28.**
- Do not undo the migration. The new functions need the column and the old ones ignore it.

## Not covered here

The Lovable-managed project `ziarptgdthwgiwbpowhj` is live and still runs its own code. Only Roderick can lock it down, from his Lovable account.
