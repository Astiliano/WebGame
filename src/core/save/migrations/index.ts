// Per-domain save migrations (arch §2.7) are written and owned by each
// domain's own track, alongside the feature they support (design §8.3 —
// in-flight entities get schema + migration tests up front, not
// retrofitted). This directory/file is the scaffolding task-T5.3-brief.md
// asks for; save.ts's `migrate()` reads each domain's OWN `migrations`
// field on its `DomainModule<S>` (core/domain-module.ts) — chained here,
// not declared here. No domain has shipped a migration yet (CURRENT_VERSION
// is still 1, arch §2.7): this file has nothing to export until one does.
export {};
