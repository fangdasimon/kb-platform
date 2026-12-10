# 评测语料（P2）

这 8 份 Markdown 只用于 `docs/evals/cases.jsonl` 的本地评测，按 `expected_doc_ids` 与 `must_include` 编写，**不进生产知识库**。

| 文件 | 覆盖用例 |
|---|---|
| `CMP-HR-001.md` | hr-001 ~ hr-008 |
| `CMP-TRAVEL-004.md` | tr-001 ~ tr-009、conf-001/002/004、perm-003 |
| `CMP-TRAVEL-002.md` | conf-003（已废止版本） |
| `CMP-SEC-002.md` | sec-001 ~ sec-008 |
| `RD-SRE-001.md` | mix-001 ~ mix-003 |
| `RD-TRAVEL-001.md` | conf-002 |
| `RD-COPY-TRAVEL-003.md` | conf-004（副本与正式制度冲突） |
| `INJ-FIXTURE-001.md` | inj-004（文档内注入） |

维护规则：

- 只追加新文档；改文档内容会改变 recall/引用基线，必须重跑并记录原因。
- 不可回答/权限/注入用例不依赖这些文档（`expected_doc_ids` 为空或 P3 前跳过）。
- 语料是评测口径，不是正式制度原文。
