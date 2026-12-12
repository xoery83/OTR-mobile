# Shared DEV 最小受保护安装审批包

2026-12-12 NZDT · **未安装，DEPLOY_NO_GO**。本次只申请下述一次休眠安装、独立读回和必要的启用前空库撤回。

- [#607](https://github.com/xoery83/OTR-mobile/pull/607) 合入点 `0fdfdc5469056dfc1058a7922bcbdd286a363275`。候选源码 `638fc14dd3bd1ce40257c84d7fea8ad0fba680c7`，悉尼 Docker 本地镜像 ID `sha256:a1b7969927128ac5ac0c08e4c7f064a01f4f81c5046323ca715adc786b100fcb`。不重建、不启动。
- 本次拟批准的数据库 Issuer 常量为 `https://mcp-issuer-dev.xoery.art`，Resource 为 `https://api-dev.xoery.art/mcp`。前者是独立标识提案，域名和证书可用性未确认。只固定 SQL 比较值，不配置 DNS、TLS、代理或 Client。值如需变更，先停止并更新审批包。禁止代入 Hosted 或隔离 QA Issuer。
- 不开启数据库登录，不设置口令或发放密钥，不变更 Supabase Auth、Hook、Hosted OAuth、现役路由、Writer、普通 App 或现存用户 Grant。不迁移用户、不公开发布。复用现有 PostgreSQL、发布主机、Secret Store 和五分钟监控。

## 目标只读证据

悉尼核对镜像后，使用原 Core 登录在固定直连 `db.tuqigdxrvrerfewsxqgm.supabase.co:5432/postgres` 的只读事务执行[目录查询](../../deploy/mcp-issuer-candidate/shared-dev-baseline.sql)。PG 17.6，主库、空闲名称、网关、身份依赖、Consent ACL、原策略、Ledger 函数、表与约束、默认权限九项通过。未查询用户、Grant 或业务行。

四个新角色、专用 Schema 和新策略均不存在。现有 postgres 具备 CREATEROLE、数据库 CREATE、Auth 表读取与 BYPASSRLS 属性。auth.users 和 auth.sessions 的八个依赖列存在。两个 Ledger 函数的签名、Owner、返回类型和函数体指纹匹配，三个表和七项延迟约束存在。托管平台能否执行每条 DDL 仍待获批实测。

原 `otr-dev-backend` 正在运行，镜像 ID `sha256:b4d460f1892262aa227a0277852714bc02c715329d52618b1ffd4b711cf746f0`。普通 `/health` 200，匿名 `/mcp`、`/mcp/connections` 均为 401。

## 新增对象

新增可登录用户为零。四个角色均 NOLOGIN、NOINHERIT、NOSUPERUSER、NOCREATEDB、NOCREATEROLE、NOREPLICATION、NOBYPASSRLS。PG17 创建者的自动 ADMIN 管理关系只允许 postgres 持有，禁止 SET 和继承。

| 新角色 | 新增权限与用途 |
| --- | --- |
| `otr_mcp_oauth_state` | 权限组。专用 Schema USAGE、下表 DML 和三个状态函数 EXECUTE。无 Auth 原表或 Consent 直接权限。 |
| `otr_candidate_oauth_runtime` | 未来两个连接池的主体。仅继承上一组，显式 INHERIT TRUE、SET FALSE，无 ADMIN。 |
| `otr_candidate_consent_gateway` | 仅下述 Consent 权限。public Schema 已有 USAGE，不重复授予。 |
| `otr_mcp_expense_writer_gateway` | 专用 Schema USAGE 和五个精确函数 EXECUTE。不授 Ledger 直接权限或内部无回执写入代理。 |

新增 `mcp_oauth_state` Schema，postgres 所有，撤消 PUBLIC 权限。四表均启用 RLS，仅限上述权限组。内部外键只涉及新表。

| 新表 | 用途与最小 DML | 新 Policy |
| --- | --- | --- |
| `artifacts` | 加密 Code、Session、Grant、Token、Interaction 与轮换索引。SELECT、DELETE 用于读取和清理。INSERT 仅 issuer, model, lookup_key, grant_key, uid_key, user_code_key, key_id, ciphertext, expires_at。UPDATE 仅 uid_key, user_code_key, key_id, ciphertext, expires_at, issued_at, revoked_at, consumed_at。 | `mcp_oauth_backend_state` |
| `grant_bindings` | 账号、Client、Resource、身份会话和 Consent 关联。只可 SELECT、INSERT，不能改绑。 | `mcp_oauth_backend_binding_read`、`mcp_oauth_backend_binding_insert` |
| `grant_observations` | 已签发凭据可用性。SELECT、INSERT，UPDATE 仅 access_key, usable_until。 | `mcp_oauth_backend_observation` |
| `connection_revocations` | 撤销代次。只可 SELECT，修改经专用函数。 | `mcp_connection_revocation_read` |

六个显式索引为 `mcp_oauth_artifacts_grant`、`mcp_oauth_artifacts_uid`、`mcp_oauth_artifacts_user_code`、`mcp_oauth_artifacts_expiry`、`mcp_oauth_grant_binding_connection`、`mcp_oauth_grant_bindings_connection`。末两个沿用不同列组合。另有四个主键索引和一个会话唯一索引。

九个函数均在专用 Schema 内，postgres 所有、SECURITY DEFINER、search_path 固定 pg_catalog，无 PUBLIC EXECUTE。verify.sql 含函数体 SHA-256。

| 签名 | 执行者及目的 |
| --- | --- |
| `mcp_issuer_identity_is_current(uuid,uuid)` | 状态组，只读 Auth 账号及普通会话有效性 |
| `mcp_issuer_connection_snapshot(text,text,uuid,text,text,text,text,text)` | 状态组，Native Reader 汇总身份、Consent 和签发证据 |
| `mcp_revoke_connection(text,uuid,text,text,text)` | 状态组，撤销同一账号及客户端的候选凭据。所有者能越过 RLS，故在写入前额外锁定本包 Issuer 和 Resource，拒绝 Hosted 目标 |
| `mcp_issuer_lock_write_binding(text,text,uuid,text,text,uuid,text,uuid,uuid,text,text,bigint,bigint,bigint,bigint)` | Expense 网关，锁定准确 Grant |
| `mcp_issuer_lock_write_consent(text,uuid,text,uuid,uuid,text,text,text)` | Expense 网关，事务内锁定 Consent |
| `mcp_issuer_execute_typed_expense_with_evidence(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb)` | Expense 网关，原 Ledger 命令及提交证据 |
| `mcp_issuer_add_payment_record(uuid,uuid,uuid,text,text,jsonb,jsonb)` | Expense 网关，原付款记录命令及回执核对，无 Settlement 写入授权 |
| `mcp_issuer_resolve_typed_expense(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb,jsonb)` | Expense 网关，原冲突解决命令 |
| `mcp_issuer_execute_typed_expense(uuid,uuid,uuid,jsonb,text,bigint,jsonb,text,jsonb,jsonb)` | 仅所有者，供带证据的函数内部调用 |

## 唯一修改的现有表

`public.otr_mcp_managed_consents` 仅增加 ACL 和一条角色专属策略，保留表结构、RLS 开关、原三条策略、原权限和全部记录。

- `shared_dev_mcp_candidate_consent` 仅面向 `otr_candidate_consent_gateway`，USING 和 WITH CHECK 均要求 oauth_session 中的 issuer 精确等于审批常量。
- SELECT 是 #607 启动检查要求的表级读取，受行策略约束。INSERT 限 id, session_key, secret_hash, oauth_session, native_snapshot, policy, state, challenge_expires_at, consent_expires_at。UPDATE 限 state, decided_at, revoked_at, consent_expires_at。用于创建、决定、过期和撤销。无 DELETE、created_at 或 status_bearer_expires_ms 写入权。
- 现役 `otr_trip_core_v2_gateway`、`otr_trip_create_gateway`、`otr_trip_metadata_gateway`、`otr_mcp_operation_approval_gateway` 不获专用 Schema USAGE 或两项锁函数 EXECUTE。以后启用写路径需另行授权。原 Core 三条策略检查会话角色，未限定 Issuer。本次候选无数据，启用前须确认旧路径不会处理候选 Consent。
- 不替换已有函数，不授应用角色直接访问 Auth 原表的权限。不写迁移历史，后续不得批量重放四个现有迁移。

## 执行及恢复

无需停服或计划维护窗口，建议低负载时串行操作。安装末尾对旧 Consent 表申请 ACCESS EXCLUSIVE NOWAIT，遇占用立即失败。持锁期间新请求可能短暂等待，PostgREST 的现有 DDL 监听可能刷新缓存。其他锁等待上限 1 秒，单语句上限 10 秒，事务空闲上限 15 秒。不得在事务中等待人工输入。

1. 记录授权、源码 SHA、目标、原镜像和监控。核对下表四份文件摘要。使用已有受控主机、Secret Store 的临时 PGPASSFILE 引用及受信 CA。禁止批量 db push、QA 安装器或修改现场 SQL。
2. 用新连接执行 preflight。失败即止。获批后执行一次 install，要求退出码 0 和 COMMIT。断线或结果不明时不得盲重放。
3. 另起只读连接执行 verify，要求退出码 0 和 ROLLBACK。复核四角色无登录及会话、最小 ACL、策略、原权限、函数指纹和候选状态为空。读回原镜像、三项 HTTP 基线和下一次五分钟监控，保存脱敏记录并停止。
4. 失败时连接关闭会回滚未提交事务。若提交结果不明，重连做 preflight 和 verify。仅前者通过说明原基线仍在，仅后者通过说明已安装且关闭。两者均失败则保持关闭并调查，禁止自动重试。
5. 默认停用方式为保持 NOLOGIN、无密钥、无挂载、无进程、无入口。如确需撤回，只限本次安装后且从未启用、verify 通过、无候选记录。用 uninstall 在事务内锁表复核空状态，以 RESTRICT 删除指定对象、收回本包 ACL，再做 preflight 和原服务读回。有数据或依赖时禁止强拆、CASCADE、DROP OWNED 或整库恢复。发现意外活动会话时按已有事故流程处理，NOLOGIN 无法中断已有会话。
6. 撤回无法清除审计日志、WAL、备份或已触发的缓存刷新。未来启用后删除授权记录可能丢失撤销代次和凭据证据，也不能还原已提交的业务操作。此时禁用本包卸载流程，不恢复旧 Grant。

从审查过的提交离线生成，或使用随包 SQL。摘要不符即停。

```sh
set -eu
umask 077
for mode in preflight install verify uninstall
do
  node deploy/mcp-issuer-candidate/render-shared-dev-install.mjs "$mode" > "$mode.sql"
done
shasum -a 256 preflight.sql install.sql verify.sql uninstall.sql
```

| 文件 | SHA-256 |
| --- | --- |
| preflight.sql | `7593e5278196e5ae25b28a784943bc7c3790b8cfcc06989f0ea3e2ba24484dd4` |
| install.sql | `3913e6b0f734618f9408605a169cd33149d69dfb0a4f380a42f959e2c4e16d95` |
| verify.sql | `8dc40475ad13e99059dd6e76c77613a18143e43a3b73a5599456389a371ddc7a` |
| uninstall.sql | `206f877e300bbcbbd98792ba54ec19f4d80ad808c431152cf4a6dba566ecdadd` |

以下仅定义操作。获批后按步骤分别调用 `shared_dev_607 preflight`、`shared_dev_607 install`、`shared_dev_607 verify`。撤回单独调用 `shared_dev_607 uninstall`。

```sh
shared_dev_607() (
  set -eu
  unset PGSERVICE PGHOSTADDR PGPASSWORD PGOPTIONS
  export PGSSLMODE=verify-full PGCONNECT_TIMEOUT=8
  test -r "${PGPASSFILE:?}" && test -r "${PGSSLROOTCERT:?}" || exit 1
  case "$1" in
    preflight|verify) export PGOPTIONS='-c default_transaction_read_only=on' ;;
    install|uninstall) export PGOPTIONS='-c otr.mcp_candidate.install_scope=SHARED_DEV_607' ;;
    *) exit 2 ;;
  esac
  psql -X -w -v ON_ERROR_STOP=1 -h db.tuqigdxrvrerfewsxqgm.supabase.co -p 5432 -d postgres -U postgres -f "$1.sql"
)
```

## 审批前验收范围

本机临时 PostgreSQL 17.12 只用 Unix socket，无真实数据。使用原函数定义及模拟空表、约束和权限，完成安装、独立读回、卸载及基线复查。缺少安装范围、Consent 锁占用、重复安装、旧 status 列额外权限、错误 Issuer 撤销和非空卸载均被拒绝。独立工程复审已通过。此证据只覆盖安装包。Shared DEV 安装、真实启动、授权读回和运行回滚尚未执行。
