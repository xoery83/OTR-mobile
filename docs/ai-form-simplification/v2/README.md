# AI Form Simplification V2 共同设计基线

新 Agent 从这里开始。本目录是 Phase A Manual Multi-Object 与 Phase B Provider Backend 的共同设计输入；Phase C 在两者完成后集成 Draft 与 Documents。**本次只整理/提交资料，没有功能开发、部署或 Provider 配置变更。**

## 阅读顺序与权威

先读仓库 `docs/CURRENT_IMPLEMENTATION_STATE.md` 与 `AGENTS.md`，随后依次读：

1. [OWNER_DECISIONS.md](OWNER_DECISIONS.md)：最新 Owner 产品原则、分线边界与对旧建议的覆盖。
2. [FIELD_CONTRACT.md](FIELD_CONTRACT.md)：双方共同采用 `OTR-AI-FORM-FIELDS-V2-2026-11-21.1`。
3. [字段矩阵](P2_P5_MANUAL_FORM_FIELD_MATRIX.md) → [输出合同建议](P2_P5_AI_OUTPUT_CONTRACT_PROPOSAL.md)。
4. [Provider 最薄调用建议](AI_PROVIDER_MINIMAL_PATH.md) 与 [Draft/保存建议](AI_FORM_DRAFT_POPULATION_DESIGN.md)：按各线范围读取，勿把建议当安装事实。

涉及产品/架构变更仍按根 AGENTS 读取规定资料；UI/copy 变更必读 `docs/architecture/ui-foundation.md` 与 `OTR_TERMINOLOGY_GLOSSARY.md`，复用 canonical primitives、翻译及 guard。只检查任务相关代码，不重复全仓/legacy Web 审计。

最新 Owner 决策高于原文；**P1/P6排除、P2–P5多对象保留、Flight点击触发、A手动Client+Backend/B仅Provider Backend/C集成、原件进入Documents且Beta可本地持久、无商业token/quota**已定，不需新Agent重新询问。授权边界见 OWNER；准备基线不等于启动实施。

## 原文来源与完整性

原文包：`OTR_AI_SIMPLIFICATION_V2_DESIGN_20261121.zip`，2026-11-21 本项目 V2 设计交付。

- ZIP SHA-256：`98f6416fcd4073ee8e6e05acfd3bd7bbe6c64f66284dc5363c575ed951660a79`。
- 当时本地原件：`/private/tmp/otr-ai-simplification-v2-20261121/OTR_AI_SIMPLIFICATION_V2_DESIGN_20261121.zip`；此临时路径仅为历史来源说明，**不是后续工作的依赖**。
- 已逐项核对 ZIP CRC、四个成员与当时 deliverables 的 byte equality。本目录四份原文直接取 ZIP bytes，未改正文、添加批注或重新格式化。
- 原文中固定 GitHub code links 保留其历史 SHA；某些 `/Users/xoery/Downloads` 或 `/private/tmp` 引用是历史材料定位，不要求新 Agent依赖这些机器私有路径。当前产品范围/决定以本目录 Owner/Field 文档自包含说明为准。

| 原文（保持 byte-exact）                                                      | SHA-256                                                            |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| [P2_P5_MANUAL_FORM_FIELD_MATRIX.md](P2_P5_MANUAL_FORM_FIELD_MATRIX.md)       | `109493600b4ae2c0b0941aeb1103c77933c3571bc1e0766d815f7f7d51fafc1a` |
| [P2_P5_AI_OUTPUT_CONTRACT_PROPOSAL.md](P2_P5_AI_OUTPUT_CONTRACT_PROPOSAL.md) | `3e120920f3d9136606d682de4ad65ebfe4ef0730dc35844313333d06e9fde63a` |
| [AI_PROVIDER_MINIMAL_PATH.md](AI_PROVIDER_MINIMAL_PATH.md)                   | `7f4513b6b27d463a7646423129df1b043063e4b1017443ff9e8107cb7381f8f4` |
| [AI_FORM_DRAFT_POPULATION_DESIGN.md](AI_FORM_DRAFT_POPULATION_DESIGN.md)     | `ef0c02832c666e5f5bd7a5e687e29eb4e6694d6d6a14269226161dc41124d56a` |

## 当前代码基线与原审计的区别

本任务通过 GitHub connector 核实远端 Main：[`31e20eefa701f33c43498e03ebaa35f7caa94df8`](https://github.com/xoery83/OTR-mobile/commit/31e20eefa701f33c43498e03ebaa35f7caa94df8)，commit subject：`Classify shared Core lease failures without exposing request data`。

本目录文档提交直接以该 SHA 为父提交，并放在独立分支 `codex/ai-form-v2-shared-baseline-20261121`。V2 原文源于 `3e57da8af74928fb908021a7d73377015b8a33fa`；已比较四类 Editor、Flight字段/保存消费者、P3/P4 shared Repository、P5 Repository、Core Save/transport、及相关Provider/材料客户端代码，这些相关路径在两 SHA 间无源码差异。没有把旧审计写成最新 Main 的全量认证。

原文中的264 tests / 3 FAIL、设备/Cloud限制仍是当时证据，未在本次资料整理中重跑或宣称已修。准备阶段只校验文档、hash、链接和Git差异；没有功能变更，无需重复广泛业务测试。

## 已批准原则与待实施技术建议

| 文档/章节            | 已批准产品原则（按最新 OWNER 修正）                                                      | 历史事实或待实施技术建议                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 字段矩阵 A0–A6、A8   | 从真实Manual Form确定字段；区分Create/Edit/隐藏/不可保存；保留正确角色与权限             | 逐字段代码库存、Save路径、默认值、测试结果是审计快照；不是永久限制或全量Cloud PASS                                                                |
| 字段矩阵 A7          | 同类型多对象、独立identity、P2显式持久有序分组；不假装独立段等于Journey                  | N份Draft宿主、顺序Save和最小owning interface衔接的具体实现待A交付                                                                                 |
| 输出合同 A9、A11–A13 | 仅当前P类、未知不造值、不赋予canonical权威、保护既有值、区分字段与原件                   | A10 JSON外壳、临时ref、enum、上限、/1或新路由标记是设计建议；隐藏字段处理依真实Manual合同。A13来源“仅会话”不能覆盖OD-09                           |
| Provider B1–B5       | 两类输入不同，只共享薄Provider基础设施；不共享Import业务编排；材料来源和未知值保留       | Search+Extraction、Vision输入方式、PDF raster增量、纯helper复用、示例endpoint/模型pin/材料上限均需B实现并核验；官方资料观察不等于真实Provider验收 |
| Provider B6–B8       | Auth/密钥/权限/请求与资源保护；不加商业计费/quota/过期QA gate                            | 超时秒数、节流/并发数、短TTL map、错误码与恢复机制是工程建议；不承诺跨进程exactly-once                                                            |
| Draft C1–C7          | 当前Draft填空、输入不被静默覆盖、一次真冲突、检查修改撤销、普通Save/Cancel、多对象不削减 | merge函数、leaf epoch/Undo组织、具体UI结构和多对象Save宿主由A/C按边界最小实现                                                                     |
| Draft C8–C9          | 扫描原件进入TripItem Documents，Beta可本地持久；现有Queue/receipt/权限与分线责任保留     | C8“是否长期关联”的开放问题已关闭；C9数据清单/验证方案是实施验收建议，不是当前READY或新授权                                                        |

四文档整体不是“所有技术细节已冻结”。不可借可调整技术方案改变既定产品范围；也不可为了遵守示例数字/DTO引入通用Task框架。

## 两个 Worktree 如何使用

两条分支必须从**同一个包含本目录的文档 commit SHA**创建，而不是从父代码 SHA `31e20eef` 分别补文件。该完整文档 SHA 在此次交付结果给出；本地共享Git仓库的任一Worktree都能用这个对象。`git log -1 --format=%H -- docs/ai-form-simplification/v2/` 可查本目录最近提交，创建时仍以交付的精确共同SHA为准。

本次不创建A/B开发Worktree，也不自行push/merge Main。Native可把此纯文档commit协调进入Main；若Main已前进，选定包含本资料的同一整合SHA再让两线从那里启动，保持新Beta修复。跨仓库/远端Agent若看不到本地对象，先由Native正常发布该文档commit/整合提交；不要假设本地commit已在GitHub。

字段变化按 FIELD_CONTRACT 同步升版，原始四文档不回写。Shared DEV/受保护接口、Schema、权限、真实Provider调用与发布需要各自现行授权；不能拿旧QA记录当可复用permit。
