# Living branches: measure the search, not just the pictures

Use this before planning a living-branch review and again after each tree expansion. It does not authorize contact, public searches, copying or publication. Stricter access restrictions always apply. Without an explicit owner request, inventory privately and stop.

## Build two queues before looking online

1. Freeze a private snapshot and date. Count unique living people per branch, including collateral lines. Resolve duplicate identities locally; use stable opaque keys, not names, row positions or hashes of names. Assign one reporting branch per person and record cross-links separately. Reconcile the branch sum with the unique total.
2. **Public starter-kit default vs. owner-authorized private archive:** By default (and for any shared or public-kit workflow), exclude opt-outs, minors (`< 18y`) and anyone whose adulthood is uncertain. In an **owner-curated, private invite-only family archive**, when the owner explicitly authorizes full family coverage including younger family members (`--include-minors`), honor that private scope strictly behind fail-closed auth (`["admin-only"]` or owner-approved family branch scope) — NEVER in public repos, starter kits, or unauthenticated assets. Do not send private identifiers, family relationships, dates, locations or other private context to search services. Do not infer identity from facial resemblance.
3. Prioritize **BFS Hop 0 → Hop 3, then Hop 4 → Hop 5, before Hop 6+**. Queue eligible people missing a usable portrait for **portrait** research (Layer 1 open-web discovery + Layer 2 owner-assisted Markdown checklist with 1-click social/photo links and local drop-folder importer). Independently queue those missing sourced biographical context for **work** research, even if a photo exists. A file, a biography, a supported credit and permission to display are different facts. Audit existing restricted images separately; do not collect replacements just because an image is hidden.
4. Split each queue by branch. Within every branch try well-anchored cases first, then explicitly return to sparse and newly added nodes. Give each key one owner per queue. Keep unresolved cases on hold rather than forcing a match. Never treat saturation in one branch as completion in another.

## Follow the evidence

- Start with permitted, captioned family material. For commissioned public work, prefer existing public work titles and previously supplied institutional links. Try the original publisher, event program, university, association, museum, team page, interview or byline. Check one different appropriate source class after an unproductive first attempt. If the first source is inconclusive and the follow-up is blocked or unavailable, use `blocked` or `deferred`, never a checked result. Retain the partial attempt in the private log. Prefer voluntary contributions; never send invitations without separate authorization.
- Publicly indexed social hints may point to a public work. Do not scrape platforms, open profiles, save snippets, collect handles, use logged-in accounts or evade access barriers. Follow the work to an independent publisher. A hint is not a checked source; a login wall is not a negative result.
- Require two independent identity anchors beyond the name. Mirrors, syndicated biographies and multiple formats of one interview count once. Preserve the exact credit, role, work date and evidence location privately. A scheduled talk is not evidence of delivery. A coauthor need not be the presenter.
- Verify the original page and the image's own caption or explicitly linked person card. A named text mention does not identify a nearby image. Reject generic banners, staff grids with ambiguous labels, unrelated avatars and unclear group photos. No biometric matching. Keep a citation rather than copying an image unless retention is authorized. Review identity, reuse rights, consent and audience separately.

## Reconcile privately

For each queue, derive the expected set again from the current authoritative snapshot. Keep the identity map, dated attempt log, evidence, reasons, source locators, shard assignments and exception list outside Git. Record source class and outcome for each attempt. Distinguish no route, blocked access, text without a labeled photo, rejected namesake and candidate awaiting review. Store one final result per person **per queue**, not one per URL. Count approved items, successfully imported items and audience-visible items separately by stable key. Verify each approved import by reading it back. Report duplicate work and unassigned people even when totals agree.

Use [the offline checker](../scripts/check_coverage.py) once per queue. Supply two private JSON objects on standard input as one array: a fresh roster and the result ledger. Both require the same `snapshot` (an opaque revision token) and `track` (`portrait` or `work`). Example with invented values:

```json
[
  {"snapshot":"v1","track":"portrait","rows":[{"id":"p1","branch":"b1"},{"id":"p2","branch":"b2"}]},
  {"snapshot":"v1","track":"portrait","rows":[{"id":"p1","result":"text_only"},{"id":"p2","result":"blocked"}]}
]
```

Run `python3 scripts/check_coverage.py < private-input.json` from the skill directory, substituting a path outside the repository. `candidate`, `rejected`, `text_only` and `no_match` require an actual permitted source check documented in the private log. `blocked` and `deferred` do not count as searched. `text_only` is specific to the portrait queue. `candidate` never means permission to use. The checker verifies accounting, not evidence, eligibility or rights. Use only opaque alphanumeric tokens, underscores or hyphens (up to 128 characters). Branch totals appear in order of first occurrence in the roster. Keep these totals private: exit 0 for exact, fully checked coverage; 1 for outstanding work; 2 for invalid input, stale revision, duplicate or unexpected IDs. Run `python3 -B scripts/test_coverage.py` with synthetic inputs to check behavior.

After expansion, diff old and new eligible sets by key. Revalidate retained decisions against the new snapshot before carrying them forward; never just relabel the old ledger. Queue additions and unresolved cases; purge revoked material. Report coverage as checked unique people / eligible people for each track and branch, separately from outcomes accounted for. An empty queue is not a successful search. Keep blocked and deferred cases visible to the owner without repeatedly querying them.

## Release boundary

Deny access by default. Keep pending material in restricted storage outside public assets, excluded from non-admin responses, thumbnails, offline caches, search and generated answers. Before any authorized release, test anonymous, unrelated, permitted and admin views, including direct media paths. After removal, rebuild derived indexes and caches and verify that the removed records and obsolete claims cannot resurface. Stop release on any leak or unverified access boundary.

Publish only reusable instructions and synthetic tests. Never ship private ledgers, example extracts, real identifiers, case counts, media, URLs, paths or commit metadata from an investigation. Inspect the complete outgoing history and file list, not just the last diff.
