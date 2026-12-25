## Summary / 变更摘要

<!-- What changed and why? / 改了什么，为什么？ -->

## Related issue / 关联 Issue

<!-- e.g. Closes #123 / 例如 Closes #123 -->

## Verification / 验证

- [ ] `DSH_NOTIFICATION_NO_TOAST=1 node tools/test.mjs --fast` passes / 通过
- [ ] `DSH_NOTIFICATION_NO_TOAST=1 node tools/test.mjs` (full suite) passes / 全量测试通过
- [ ] Tests added or updated for behaviour changes / 行为变更已补充或更新测试
- [ ] Any changed `.ps1` with non-ASCII text is saved as UTF-8 with BOM and parses in Windows PowerShell 5.1 / 含非 ASCII 的 `.ps1` 为 UTF-8 with BOM 且通过 PS 5.1 语法解析

## Privacy & security checklist / 隐私与安全自查

- [ ] No local user paths, personal emails, tokens, credentials or real session IDs in the diff / diff 中无本机路径、个人邮箱、令牌、凭据或真实会话 id
- [ ] No HKLM writes, admin elevation, outbound network calls or arbitrary shell execution added / 未新增 HKLM 写入、提权、对外联网或任意 shell 执行
- [ ] Approval actions still never call `ctx.approval.decide` / `ctx.approval.request` / 审批操作仍不调用 `ctx.approval.decide` / `ctx.approval.request`
- [ ] Plugin `inject` remains array-shaped for both Host and Client / Host 与 Client 的 `inject` 仍为数组形式
- [ ] No package version bump included (releases are separate) / 未夹带版本号变更（发版单独进行）
- [ ] Public docs (`README.public.md`, `docs-public/`) updated if user-facing behaviour changed / 用户可见行为变更已同步公开文档
