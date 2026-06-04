# ArecBurn Monthly ART/AKRE Calculator

该脚本用于按月计算：
- ART 发行数量（`amountARECNFTCertified` 月增量）
- ART 销毁数量（`amountARECOffsetClaimed` 月增量）
- AKRE 总费用（按 `1 ART = 1000 AKRE`）
- AKRE 销毁数量（80%）
- 转给 Arkreen 基金会数量（20%）

## 1. 依赖环境

- Node.js 18+
- npm

## 2. 安装依赖

```bash
npm install
```

## 3. 运行脚本

```bash
npm run calc -- --start 2026-01 --end 2026-05 (1-4月)
npm run calc -- --start 2026-04 --end 2026-05 (4月)
npm run calc -- --start 2026-05 --end 2026-06 (5月)

```

参数说明：
- `--start`：起始月份（含），格式 `YYYY-MM`
- `--end`：结束月份（不含），格式 `YYYY-MM`
- `--endpoint`：GraphQL 子图地址，默认：
  - `https://api.studio.thegraph.com/query/44303/arec-graph/v0.3.13`
- `--output`：输出目录，默认 `output`
- `--artDecimals`：ART decimals，默认 `9`
- `--akreDecimals`：AKRE decimals，默认 `18`
- `--akrePerArt`：费率（每 1 ART 需要多少 AKRE），默认 `1000`
- `--graphAmountUnit`：子图金额字段单位，默认 `raw`
  - `raw`：子图返回最小单位整数（常见 BigInt）
  - `token`：子图返回带小数的人类可读数量

示例（如果子图返回的是 token 单位）：

```bash
npm run calc -- --start 2026-01 --end 2026-05 --graphAmountUnit token
```

## 4. 计算逻辑

对每个月 `M`（其中 `M` 满足 `start <= M < end`）：

1. 查询 `M` 月初 dayId 的累计值。
2. 查询 `M+1` 月初 dayId 的累计值。
3. 月发行量：
   - `ART_issued(M) = Certified(M+1月初累计) - Certified(M月初累计)`
4. 月销毁量：
   - `ART_destroyed(M) = OffsetClaimed(M+1月初累计) - OffsetClaimed(M月初累计)`
5. AKRE 计费基数：
   - `ART_fee_base(M) = ART_issued(M) + ART_destroyed(M)`
6. AKRE 总费用：
   - `AKRE_fee(M) = ART_fee_base(M) * 1000`
7. 发行费用（独立计算并分配）：
   - `AKRE_issue_fee(M) = ART_issued(M) * 1000`
   - `AKRE_issue_burn(M) = AKRE_issue_fee(M) * 80%`
   - `AKRE_issue_foundation(M) = AKRE_issue_fee(M) * 20%`
8. 消费/销毁费用（独立计算并分配）：
   - `AKRE_consume_fee(M) = ART_destroyed(M) * 1000`
   - `AKRE_consume_burn(M) = AKRE_consume_fee(M) * 80%`
   - `AKRE_consume_foundation(M) = AKRE_consume_fee(M) * 20%`
9. 汇总：
   - `AKRE_burn(M) = AKRE_issue_burn(M) + AKRE_consume_burn(M)`
   - `AKRE_foundation(M) = AKRE_issue_foundation(M) + AKRE_consume_foundation(M)`

## 5. dayId 与日期关系

脚本内部按 UTC 计算：

- `dayId = floor(timestamp_ms / 86400000)`

例如：
- `2026-05-01 (UTC)` 对应 dayId `20574`

这与您的示例保持一致。

## 6. 输出结果

脚本会在输出目录生成：

- `monthly-akre-report.json`
- `monthly-akre-report.csv`

新增明细字段（JSON/CSV 中均包含）：

- `akreIssueFee`
- `akreIssueBurn80pct`
- `akreIssueToFoundation20pct`
- `akreConsumeFee`
- `akreConsumeBurn80pct`
- `akreConsumeToFoundation20pct`

并在终端显示每月汇总表。

## 7. 关键口径（已按你的要求实现）

1. AKRE 费用同时对 ART 发行与 ART 消费（销毁）收取。
2. 发行费用与消费费用分别独立按 80/20 分配：
   - 80% 销毁
   - 20% 转基金会

## 8. 常见问题

1. 报错 `No arecsnapshorts record found for day id ...`
- 原因：该 dayId 在子图中没有对应快照。
- 处理：确认 `--end` 是排除上界。例如 `--start 2026-05 --end 2026-06` 只计算 2026-05；如果子图当天快照尚未生成，也需要缩小时间范围或等待数据补齐。

2. 报错 `Expected integer raw amount ...`
- 原因：当前按 `raw` 解析，但子图返回了小数字符串。
- 处理：加参数 `--graphAmountUnit token`。
