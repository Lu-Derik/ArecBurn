import ExcelJS from "exceljs";

type Snapshot = {
  id: string;
  amountARECNFTCertified: string;
  amountARECOffsetClaimed: string;
};

type RawGraphResponse = {
  data?: {
    arecsnapshorts?: Snapshot[];
  };
  errors?: Array<{ message: string }>;
};

type MonthlyRecord = {
  month: string;
  monthStartDayId: number;
  nextMonthStartDayId: number;
  artIssuedRaw: bigint;
  artDestroyedRaw: bigint;
  akreIssueFeeRaw: bigint;
  akreConsumeFeeRaw: bigint;
  akreIssueBurnRaw: bigint;
  akreIssueToFoundationRaw: bigint;
  akreConsumeBurnRaw: bigint;
  akreConsumeToFoundationRaw: bigint;
  artFeeBaseRaw: bigint;
  akreFeeRaw: bigint;
  akreBurnRaw: bigint;
  akreToFoundationRaw: bigint;
};

type CliOptions = {
  endpoint: string;
  startMonth: string;
  endMonth: string;
  outputDir: string;
  artDecimals: number;
  akreDecimals: number;
  akrePerArt: bigint;
  graphAmountUnit: "raw" | "token";
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const DEFAULT_ENDPOINT = "https://api.studio.thegraph.com/query/44303/arec-graph/v0.3.13";

function parseArgs(argv: string[]): CliOptions {
  const argMap = new Map<string, string>();

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      continue;
    }
    const key = token.slice(2);
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for argument --${key}`);
    }
    argMap.set(key, value);
    i += 1;
  }

  const startMonth = argMap.get("start");
  const endMonth = argMap.get("end");
  if (!startMonth || !/^\d{4}-\d{2}$/.test(startMonth)) {
    throw new Error("Please provide --start in YYYY-MM format, e.g. --start 2026-01");
  }
  if (!endMonth || !/^\d{4}-\d{2}$/.test(endMonth)) {
    throw new Error("Please provide --end in YYYY-MM format, e.g. --end 2026-06");
  }

  const graphAmountUnit = argMap.get("graphAmountUnit") ?? "raw";
  if (graphAmountUnit !== "raw" && graphAmountUnit !== "token") {
    throw new Error("--graphAmountUnit must be either raw or token");
  }

  const endpoint = argMap.get("endpoint") ?? DEFAULT_ENDPOINT;
  const outputDir = argMap.get("output") ?? "output";
  const artDecimals = Number(argMap.get("artDecimals") ?? "9");
  const akreDecimals = Number(argMap.get("akreDecimals") ?? "18");
  const akrePerArt = BigInt(argMap.get("akrePerArt") ?? "1000");

  if (!Number.isInteger(artDecimals) || artDecimals < 0) {
    throw new Error("--artDecimals must be a non-negative integer");
  }
  if (!Number.isInteger(akreDecimals) || akreDecimals < 0) {
    throw new Error("--akreDecimals must be a non-negative integer");
  }

  const [sYear, sMonth] = parseMonth(startMonth);
  const [eYear, eMonth] = parseMonth(endMonth);
  const startDate = new Date(Date.UTC(sYear, sMonth - 1, 1));
  const endDate = new Date(Date.UTC(eYear, eMonth - 1, 1));
  if (endDate <= startDate) {
    throw new Error("--end month must be greater than --start month because it is exclusive");
  }

  return {
    endpoint,
    startMonth,
    endMonth,
    outputDir,
    artDecimals,
    akreDecimals,
    akrePerArt,
    graphAmountUnit,
  };
}

function parseMonth(month: string): [number, number] {
  const [yearStr, monthStr] = month.split("-");
  const year = Number(yearStr);
  const mm = Number(monthStr);
  if (!Number.isInteger(year) || !Number.isInteger(mm) || mm < 1 || mm > 12) {
    throw new Error(`Invalid month format: ${month}`);
  }
  return [year, mm];
}

function monthToDate(month: string): Date {
  const [year, mm] = parseMonth(month);
  return new Date(Date.UTC(year, mm - 1, 1));
}

function formatMonth(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function addMonths(date: Date, months: number): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
}

function getDayId(date: Date): number {
  return Math.floor(date.getTime() / MS_PER_DAY);
}

function power10(decimals: number): bigint {
  return BigInt("1" + "0".repeat(decimals));
}

function parseDecimalToScaledInt(input: string, decimals: number): bigint {
  const normalized = input.trim();
  if (!/^[0-9]+(?:\.[0-9]+)?$/.test(normalized)) {
    throw new Error(`Cannot parse decimal value: ${input}`);
  }

  const [intPart, fracPart = ""] = normalized.split(".");
  if (fracPart.length > decimals) {
    throw new Error(`Value ${input} has more than ${decimals} decimal places`);
  }

  const scaled = intPart + fracPart.padEnd(decimals, "0");
  return BigInt(scaled);
}

function formatScaledInt(value: bigint, decimals: number): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const scale = power10(decimals);
  const integer = abs / scale;
  const fraction = abs % scale;

  if (fraction === 0n) {
    return `${negative ? "-" : ""}${integer.toString()}`;
  }

  let fracStr = fraction.toString().padStart(decimals, "0");
  fracStr = fracStr.replace(/0+$/, "");
  return `${negative ? "-" : ""}${integer.toString()}.${fracStr}`;
}

function formatScaledIntFixed(value: bigint, decimals: number, displayDecimals: number): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;

  let adjusted = abs;
  let workingDecimals = decimals;

  if (displayDecimals < decimals) {
    const divisor = power10(decimals - displayDecimals);
    adjusted = abs / divisor;
    workingDecimals = displayDecimals;
  } else if (displayDecimals > decimals) {
    const multiplier = power10(displayDecimals - decimals);
    adjusted = abs * multiplier;
    workingDecimals = displayDecimals;
  }

  const scale = power10(workingDecimals);
  const integer = adjusted / scale;
  const fraction = adjusted % scale;
  const fracStr = fraction.toString().padStart(workingDecimals, "0");
  return `${negative ? "-" : ""}${integer.toString()}.${fracStr}`;
}

function withThousands(value: string): string {
  const [intPart, fracPart] = value.split(".");
  const negative = intPart.startsWith("-");
  const absInt = negative ? intPart.slice(1) : intPart;
  const grouped = absInt.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const signedInt = negative ? `-${grouped}` : grouped;
  return fracPart === undefined ? signedInt : `${signedInt}.${fracPart}`;
}

async function fetchSnapshot(endpoint: string, dayId: number): Promise<Snapshot> {
  const query = `query GetSnapshot($id: String!) {
    arecsnapshorts(where: { id: $id }) {
      id
      amountARECNFTCertified
      amountARECOffsetClaimed
    }
  }`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query,
      variables: {
        id: String(dayId),
      },
    }),
  });

  if (!response.ok) {
    throw new Error(`Graph request failed: HTTP ${response.status}`);
  }

  const json = (await response.json()) as RawGraphResponse;
  if (json.errors && json.errors.length > 0) {
    throw new Error(`Graph returned errors: ${json.errors.map((e) => e.message).join("; ")}`);
  }

  const row = json.data?.arecsnapshorts?.[0];
  if (!row) {
    throw new Error(`No arecsnapshorts record found for day id ${dayId}`);
  }

  return row;
}

function normalizeGraphAmount(value: string, amountUnit: "raw" | "token", decimals: number): bigint {
  if (amountUnit === "raw") {
    if (!/^\d+$/.test(value.trim())) {
      throw new Error(
        `Expected integer raw amount from subgraph, got ${value}. Use --graphAmountUnit token if this field is decimal.`
      );
    }
    return BigInt(value);
  }

  return parseDecimalToScaledInt(value, decimals);
}

function monthList(startMonth: string, endMonthExclusive: string): string[] {
  const out: string[] = [];
  let cursor = monthToDate(startMonth);
  const end = monthToDate(endMonthExclusive);

  while (cursor < end) {
    out.push(formatMonth(cursor));
    cursor = addMonths(cursor, 1);
  }

  return out;
}

function monthStartDate(month: string): Date {
  return monthToDate(month);
}

function computeMonthly(
  months: string[],
  cumulativeByDayId: Map<number, Snapshot>,
  opts: CliOptions
): MonthlyRecord[] {
  const records: MonthlyRecord[] = [];

  const artScale = power10(opts.artDecimals);
  const akreScale = power10(opts.akreDecimals);

  for (const month of months) {
    const startDate = monthStartDate(month);
    const nextStartDate = addMonths(startDate, 1);
    const startDayId = getDayId(startDate);
    const nextDayId = getDayId(nextStartDate);

    const prev = cumulativeByDayId.get(startDayId);
    const curr = cumulativeByDayId.get(nextDayId);

    if (!prev || !curr) {
      throw new Error(`Missing snapshot for month ${month}, day ids ${startDayId} and ${nextDayId}`);
    }

    const prevIssued = normalizeGraphAmount(prev.amountARECNFTCertified, opts.graphAmountUnit, opts.artDecimals);
    const currIssued = normalizeGraphAmount(curr.amountARECNFTCertified, opts.graphAmountUnit, opts.artDecimals);

    const prevDestroyed = normalizeGraphAmount(prev.amountARECOffsetClaimed, opts.graphAmountUnit, opts.artDecimals);
    const currDestroyed = normalizeGraphAmount(curr.amountARECOffsetClaimed, opts.graphAmountUnit, opts.artDecimals);

    const artIssuedRaw = currIssued - prevIssued;
    const artDestroyedRaw = currDestroyed - prevDestroyed;
    const artFeeBaseRaw = artIssuedRaw + artDestroyedRaw;

    if (artFeeBaseRaw < 0n) {
      throw new Error(`Monthly ART fee base < 0 for ${month}; please verify subgraph data consistency`);
    }

    const akreIssueFeeRaw = (artIssuedRaw * opts.akrePerArt * akreScale) / artScale;
    const akreConsumeFeeRaw = (artDestroyedRaw * opts.akrePerArt * akreScale) / artScale;

    // Issuance and consumption are both split by 80/20 as requested.
    const akreIssueBurnRaw = (akreIssueFeeRaw * 80n) / 100n;
    const akreIssueToFoundationRaw = akreIssueFeeRaw - akreIssueBurnRaw;
    const akreConsumeBurnRaw = (akreConsumeFeeRaw * 80n) / 100n;
    const akreConsumeToFoundationRaw = akreConsumeFeeRaw - akreConsumeBurnRaw;

    const akreFeeRaw = akreIssueFeeRaw + akreConsumeFeeRaw;
    const akreBurnRaw = akreIssueBurnRaw + akreConsumeBurnRaw;
    const akreToFoundationRaw = akreIssueToFoundationRaw + akreConsumeToFoundationRaw;

    records.push({
      month,
      monthStartDayId: startDayId,
      nextMonthStartDayId: nextDayId,
      artIssuedRaw,
      artDestroyedRaw,
      akreIssueFeeRaw,
      akreConsumeFeeRaw,
      akreIssueBurnRaw,
      akreIssueToFoundationRaw,
      akreConsumeBurnRaw,
      akreConsumeToFoundationRaw,
      artFeeBaseRaw,
      akreFeeRaw,
      akreBurnRaw,
      akreToFoundationRaw,
    });
  }

  return records;
}

function recordsToCsv(records: MonthlyRecord[], opts: CliOptions): string {
  const header = [
    "month",
    "monthStartDayId",
    "nextMonthStartDayId",
    "artIssued",
    "artDestroyed",
    "akreIssueFee",
    "akreIssueBurn80pct",
    "akreIssueToFoundation20pct",
    "akreConsumeFee",
    "akreConsumeBurn80pct",
    "akreConsumeToFoundation20pct",
    "artFeeBase",
    "akreTotalFee",
    "akreBurn80pct",
    "akreToFoundation20pct",
  ];

  const rows = records.map((r) =>
    [
      r.month,
      String(r.monthStartDayId),
      String(r.nextMonthStartDayId),
      formatScaledInt(r.artIssuedRaw, opts.artDecimals),
      formatScaledInt(r.artDestroyedRaw, opts.artDecimals),
      formatScaledInt(r.akreIssueFeeRaw, opts.akreDecimals),
      formatScaledInt(r.akreIssueBurnRaw, opts.akreDecimals),
      formatScaledInt(r.akreIssueToFoundationRaw, opts.akreDecimals),
      formatScaledInt(r.akreConsumeFeeRaw, opts.akreDecimals),
      formatScaledInt(r.akreConsumeBurnRaw, opts.akreDecimals),
      formatScaledInt(r.akreConsumeToFoundationRaw, opts.akreDecimals),
      formatScaledInt(r.artFeeBaseRaw, opts.artDecimals),
      formatScaledInt(r.akreFeeRaw, opts.akreDecimals),
      formatScaledInt(r.akreBurnRaw, opts.akreDecimals),
      formatScaledInt(r.akreToFoundationRaw, opts.akreDecimals),
    ].join(",")
  );

  return [header.join(","), ...rows].join("\n") + "\n";
}

function recordsToCnCsv(records: MonthlyRecord[], opts: CliOptions): string {
  const header = [
    "收入项目",
    "收入(AKRE)",
    "销毁数量(80%)",
    "Treasury基金收入(20%)",
    "合计销毁",
    "Treasury基金合计收入",
  ];

  const rows: string[] = [];

  for (const r of records) {
    const [year, month] = r.month.split("-");
    const monthLabel = `${year}年${Number(month)}月份`;

    rows.push(
      [
        `${monthLabel}发行收入`,
        formatScaledIntFixed(r.akreIssueFeeRaw, opts.akreDecimals, 7),
        formatScaledIntFixed(r.akreIssueBurnRaw, opts.akreDecimals, 9),
        formatScaledIntFixed(r.akreIssueToFoundationRaw, opts.akreDecimals, 9),
        formatScaledIntFixed(r.akreBurnRaw, opts.akreDecimals, 9),
        formatScaledIntFixed(r.akreToFoundationRaw, opts.akreDecimals, 9),
      ].join(",")
    );

    rows.push(
      [
        `${monthLabel}消纳收入`,
        formatScaledIntFixed(r.akreConsumeFeeRaw, opts.akreDecimals, 7),
        formatScaledIntFixed(r.akreConsumeBurnRaw, opts.akreDecimals, 9),
        formatScaledIntFixed(r.akreConsumeToFoundationRaw, opts.akreDecimals, 9),
        "",
        "",
      ].join(",")
    );
  }

  return [header.join(","), ...rows].join("\n") + "\n";
}

async function writeCnXlsx(records: MonthlyRecord[], opts: CliOptions, filePath: string): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Monthly AKRE");
  worksheet.views = [{ state: "frozen", ySplit: 1 }];

  worksheet.columns = [
    { header: "收入项目", key: "col1", width: 28 },
    { header: "收入(AKRE)", key: "col2", width: 18 },
    { header: "销毁数量(80%)", key: "col3", width: 22 },
    { header: "Treasury基金收入(20%)", key: "col4", width: 24 },
    { header: "合计销毁", key: "col5", width: 20 },
    { header: "Treasury基金合计收入", key: "col6", width: 24 },
  ];

  const headerRow = worksheet.getRow(1);
  headerRow.font = { bold: true, name: "Microsoft YaHei", size: 12 };
  headerRow.alignment = { vertical: "middle", horizontal: "center" };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFE6E6E6" },
  };
  headerRow.height = 26;
  worksheet.autoFilter = "A1:F1";

  const groupedRows: Array<{ issue: number; consume: number }> = [];

  for (let index = 0; index < records.length; index += 1) {
    const r = records[index];
    const [year, month] = r.month.split("-");
    const monthLabel = `${year}年${Number(month)}月份`;
    const isAltGroup = index % 2 === 0;
    const groupFill = isAltGroup
      ? {
          type: "pattern" as const,
          pattern: "solid" as const,
          fgColor: { argb: "FFF7F7F7" },
        }
      : undefined;

    const issueRow = worksheet.addRow({
      col1: `${monthLabel}发行收入`,
      col2: withThousands(formatScaledIntFixed(r.akreIssueFeeRaw, opts.akreDecimals, 7)),
      col3: withThousands(formatScaledIntFixed(r.akreIssueBurnRaw, opts.akreDecimals, 9)),
      col4: withThousands(formatScaledIntFixed(r.akreIssueToFoundationRaw, opts.akreDecimals, 9)),
      col5: withThousands(formatScaledIntFixed(r.akreBurnRaw, opts.akreDecimals, 9)),
      col6: withThousands(formatScaledIntFixed(r.akreToFoundationRaw, opts.akreDecimals, 9)),
    });
    issueRow.height = 24;

    const consumeRow = worksheet.addRow({
      col1: `${monthLabel}消纳收入`,
      col2: withThousands(formatScaledIntFixed(r.akreConsumeFeeRaw, opts.akreDecimals, 7)),
      col3: withThousands(formatScaledIntFixed(r.akreConsumeBurnRaw, opts.akreDecimals, 9)),
      col4: withThousands(formatScaledIntFixed(r.akreConsumeToFoundationRaw, opts.akreDecimals, 9)),
      col5: "",
      col6: "",
    });
    consumeRow.height = 24;

    worksheet.mergeCells(issueRow.number, 5, consumeRow.number, 5);
    worksheet.mergeCells(issueRow.number, 6, consumeRow.number, 6);
    groupedRows.push({ issue: issueRow.number, consume: consumeRow.number });

    if (groupFill) {
      for (let col = 1; col <= 6; col += 1) {
        worksheet.getCell(issueRow.number, col).fill = groupFill;
        worksheet.getCell(consumeRow.number, col).fill = groupFill;
      }
    }
  }

  for (let row = 1; row <= worksheet.rowCount; row += 1) {
    for (let col = 1; col <= 6; col += 1) {
      const cell = worksheet.getCell(row, col);
      if (row === 1) {
        cell.alignment = { vertical: "middle", horizontal: "center" };
      } else if (col === 1) {
        cell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
      } else {
        cell.alignment = { vertical: "middle", horizontal: "right" };
      }
      cell.border = {
        top: { style: "thin" },
        left: { style: "thin" },
        bottom: { style: "thin" },
        right: { style: "thin" },
      };
      if (row > 1) {
        cell.font = { name: "Microsoft YaHei", size: 11 };
      }
    }
  }

  const lastRow = worksheet.rowCount;

  for (let col = 1; col <= 6; col += 1) {
    worksheet.getCell(1, col).border = {
      ...worksheet.getCell(1, col).border,
      top: { style: "medium" },
    };
    worksheet.getCell(lastRow, col).border = {
      ...worksheet.getCell(lastRow, col).border,
      bottom: { style: "medium" },
    };
  }

  for (let row = 1; row <= lastRow; row += 1) {
    worksheet.getCell(row, 1).border = {
      ...worksheet.getCell(row, 1).border,
      left: { style: "medium" },
    };
    worksheet.getCell(row, 6).border = {
      ...worksheet.getCell(row, 6).border,
      right: { style: "medium" },
    };
  }

  for (const pair of groupedRows) {
    for (let col = 1; col <= 6; col += 1) {
      worksheet.getCell(pair.issue, col).border = {
        ...worksheet.getCell(pair.issue, col).border,
        top: { style: "medium" },
      };
      worksheet.getCell(pair.consume, col).border = {
        ...worksheet.getCell(pair.consume, col).border,
        bottom: { style: "medium" },
      };
    }
  }

  await workbook.xlsx.writeFile(filePath);
}

function summaryToConsole(records: MonthlyRecord[], opts: CliOptions): void {
  const table = records.map((r) => ({
    month: r.month,
    artIssued: formatScaledInt(r.artIssuedRaw, opts.artDecimals),
    artDestroyed: formatScaledInt(r.artDestroyedRaw, opts.artDecimals),
    akreIssueBurn: formatScaledInt(r.akreIssueBurnRaw, opts.akreDecimals),
    akreIssueToFoundation: formatScaledInt(r.akreIssueToFoundationRaw, opts.akreDecimals),
    akreConsumeBurn: formatScaledInt(r.akreConsumeBurnRaw, opts.akreDecimals),
    akreConsumeToFoundation: formatScaledInt(r.akreConsumeToFoundationRaw, opts.akreDecimals),
    akreBurn: formatScaledInt(r.akreBurnRaw, opts.akreDecimals),
    akreToFoundation: formatScaledInt(r.akreToFoundationRaw, opts.akreDecimals),
  }));
  console.table(table);
}

async function main(): Promise<void> {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");

  const opts = parseArgs(process.argv.slice(2));

  const months = monthList(opts.startMonth, opts.endMonth);
  const dayIdsToQuery = new Set<number>();

  for (const month of months) {
    const start = monthStartDate(month);
    dayIdsToQuery.add(getDayId(start));
    dayIdsToQuery.add(getDayId(addMonths(start, 1)));
  }

  const sortedDayIds = Array.from(dayIdsToQuery).sort((a, b) => a - b);

  console.log(`Fetching ${sortedDayIds.length} snapshots from subgraph...`);

  const cumulativeByDayId = new Map<number, Snapshot>();
  for (const dayId of sortedDayIds) {
    const row = await fetchSnapshot(opts.endpoint, dayId);
    cumulativeByDayId.set(dayId, row);
  }

  const records = computeMonthly(months, cumulativeByDayId, opts);

  summaryToConsole(records, opts);

  await fs.mkdir(opts.outputDir, { recursive: true });

  const jsonPath = path.join(opts.outputDir, "monthly-akre-report.json");
  const csvPath = path.join(opts.outputDir, "monthly-akre-report.csv");
  const cnCsvPath = path.join(opts.outputDir, "monthly-akre-report-cn.csv");
  const cnXlsxPath = path.join(opts.outputDir, "monthly-akre-report-cn.xlsx");
  const cnXlsxBeautifiedPath = path.join(opts.outputDir, "monthly-akre-report-cn-beautified.xlsx");

  const jsonPayload = {
    endpoint: opts.endpoint,
    assumptions: {
      feeModel: "AKRE fee is charged on ART issued and ART consumed (destroyed)",
      split: "Both issuance fee and consumption fee are split into 80% burn, 20% foundation",
      rate: `${opts.akrePerArt.toString()} AKRE per 1 ART`,
      graphAmountUnit: opts.graphAmountUnit,
      artDecimals: opts.artDecimals,
      akreDecimals: opts.akreDecimals,
    },
    records: records.map((r) => ({
      month: r.month,
      monthStartDayId: r.monthStartDayId,
      nextMonthStartDayId: r.nextMonthStartDayId,
      artIssued: formatScaledInt(r.artIssuedRaw, opts.artDecimals),
      artDestroyed: formatScaledInt(r.artDestroyedRaw, opts.artDecimals),
      akreIssueFee: formatScaledInt(r.akreIssueFeeRaw, opts.akreDecimals),
      akreIssueBurn80pct: formatScaledInt(r.akreIssueBurnRaw, opts.akreDecimals),
      akreIssueToFoundation20pct: formatScaledInt(r.akreIssueToFoundationRaw, opts.akreDecimals),
      akreConsumeFee: formatScaledInt(r.akreConsumeFeeRaw, opts.akreDecimals),
      akreConsumeBurn80pct: formatScaledInt(r.akreConsumeBurnRaw, opts.akreDecimals),
      akreConsumeToFoundation20pct: formatScaledInt(r.akreConsumeToFoundationRaw, opts.akreDecimals),
      artFeeBase: formatScaledInt(r.artFeeBaseRaw, opts.artDecimals),
      akreTotalFee: formatScaledInt(r.akreFeeRaw, opts.akreDecimals),
      akreBurn80pct: formatScaledInt(r.akreBurnRaw, opts.akreDecimals),
      akreToFoundation20pct: formatScaledInt(r.akreToFoundationRaw, opts.akreDecimals),
    })),
  };

  await fs.writeFile(jsonPath, JSON.stringify(jsonPayload, null, 2), "utf8");
  await fs.writeFile(csvPath, recordsToCsv(records, opts), "utf8");
  await fs.writeFile(cnCsvPath, recordsToCnCsv(records, opts), "utf8");
  await writeCnXlsx(records, opts, cnXlsxPath);
  await writeCnXlsx(records, opts, cnXlsxBeautifiedPath);

  console.log(`Report written to: ${jsonPath}`);
  console.log(`Report written to: ${csvPath}`);
  console.log(`Report written to: ${cnCsvPath}`);
  console.log(`Report written to: ${cnXlsxPath}`);
  console.log(`Report written to: ${cnXlsxBeautifiedPath}`);
}

main().catch((error) => {
  console.error("Failed to calculate monthly ART/AKRE report.");
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
