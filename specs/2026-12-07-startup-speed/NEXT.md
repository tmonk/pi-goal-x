# What is left

The light shell is done (see PRODUCT.md and TECH.md). The path with a goal is still bound by loading about 600 KB of source in about 85 files: 70ms warm, 1s cold, against 3ms of actual work. Ideas, in order of size:

- Split `goal-events.ts` (33 KB) so the compaction, checkpoint and audit handlers load on first use.
- Smaller settings code on the goal path: `settings/schema.ts` and `resolve.ts` are 33 KB for a few hot keys.
- Cold start is about 3ms per KB of source plus a fixed cost for jiti's own warm-up. Every KB cut from the light shell is worth about 3ms on the first start after an install.
