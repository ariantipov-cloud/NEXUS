# NEXUS engineering status — 2026-12-05

## Repository and access
- Private repository: `ariantipov-cloud/NEXUS`.
- GitHub connector installation is active for the owner account.
- Verified repository permissions: admin, maintain, pull, push.
- Initial commit: `eb9f9fc056bc180ec0c9b56ef522eab8f38830b1`.

## Local workspace verification
The consolidated workspace was extracted from `NEXUS_Engineering_Workspace_2026-12-05.zip`.
Backend command: `node --test`.
Result: **122 tests passed, 0 failed**.
The package declares Node.js >=20. The current runtime test run completed successfully.

## Important qualification
The four-case benchmark is synthetic regression coverage. It is not evidence of live-web precision or recall. No live provider comparison has been completed.

## Production baseline and restrictions
- Railway Search API source could not be recovered in lossless form.
- A previous Railway source build failed with a Bun parser error. Do not overwrite the currently deployed source from a lossy extraction.
- Tavily key is configured in Railway as `TAVILY_API_KEY`, but the deployed Search API source was not shown to call Tavily.
- The local workspace contains Tavily and Brave adapters, but production integration is unverified.
- Worker endpoint and migrations are not deployed.
- Android Gradle build is unverified; the Android scaffold is not a released application.
- Production database backups/PITR are not configured. Do not apply migrations without an agreed recovery plan.
- Do not upgrade Railway or incur paid provider spend without explicit authorization.

## Next engineering gates
1. Import the complete source workspace and verify repository contents.
2. Recover a trustworthy, lossless production source snapshot.
3. Establish a manually labelled real-world query corpus (Russian and English).
4. Run provider shadow comparisons: relevant unique results, Precision@5, Recall@K, freshness, location correctness, overlap, failures, p95 latency, and cost per relevant result.
5. Only then wire optional providers into production behind flags and budgets.
6. Implement persistent context, matching, scheduled observation, and Android integration after retrieval quality is measurable.
