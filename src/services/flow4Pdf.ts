import pdfMake from "pdfmake/build/pdfmake";
import fonts from "pdfmake/build/vfs_fonts";
import type { Column, Content, Size, TableCell } from "pdfmake/interfaces";
import { curveCaption, excludedRuns, percent, violationName } from "./flow4Labels";
import type { OrderScore } from "./flow4Reports";
import type { Report } from "./flow4Api";

pdfMake.addVirtualFileSystem(fonts);

const green = "#16764f", blue = "#1569aa", ink = "#17362c", muted = "#506961";
const grid = "#d9e6e0";

function table(headers: string[], widths: Size[], rows: TableCell[][], color: string): Content {
  return {
    table: {
      headerRows: 1, dontBreakRows: true, widths,
      body: [headers.map(text => ({ text, bold: true, color: "white", fillColor: color })), ...rows],
    },
    layout: {
      hLineWidth: () => 0, vLineWidth: () => 0,
      fillColor: row => row % 2 ? "#f0f5f3" : "white",
      paddingTop: () => 4, paddingBottom: () => 4,
    },
  };
}

function orderColumn(name: string, score: OrderScore, color: string, vi: boolean): Column {
  const { rows, first, apfd } = score;
  const positions = first.map(item => item.position).join(" + ");
  return { stack: [
    { columns: [
      { text: "APFD " + name, fontSize: 14, bold: true, color },
      { text: percent(apfd, vi), width: 76, alignment: "right", fontSize: 14, bold: true, color },
    ], margin: [0, 0, 0, 8] },
    table(["#", vi ? "Kịch bản" : "Scenario", vi ? "Kết quả" : "Result", vi ? "Vi phạm" : "Violation"],
      [18, "*", 46, 93], rows.map((row, i) => {
        const tone = row.violation ? "#aa3728" : green;
        return [String(i + 1), row.name, { text: row.violation ? "FAIL" : "PASS", bold: true, color: tone },
          { text: violationName(row.violation, vi), color: tone }];
      }), color),
    ...(first.length ? [
      { text: vi ? "Vị trí phát hiện đầu tiên" : "First detection by violation", bold: true, margin: [0, 12, 0, 5] },
      { text: first.map(f => violationName(f.violation, vi).replaceAll(" ", "\u00a0") + "\u00a0\u00a0#" + f.position).join("     "), lineHeight: 1.4 },
      { text: `APFD = 1 − (${positions}) / (${rows.length} × ${first.length}) + 1 / (2 × ${rows.length}) = ${percent(apfd, vi)}`,
        color, bold: true, margin: [0, 9, 0, 0] },
    ] satisfies Content[] : []),
  ] };
}

function curveSvg(proposed: OrderScore, random: OrderScore) {
  const x = (ratio: number) => 44 + 348 * ratio;
  const y = (ratio: number) => 241 - 220 * ratio;
  const series = (score: OrderScore, color: string, dashed: boolean) => {
    const points = [0, ...score.curve].map((value, i) => [x(i / score.rows.length), y(value / score.first.length)]);
    return `<polyline fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"
      ${dashed ? 'stroke-dasharray="6 4"' : ""} points="${points.map(p => p.join(",")).join(" ")}"/>
      ${points.slice(1).map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="${dashed ? 2.5 : 3.7}"
        fill="${dashed ? "white" : color}" stroke="${color}" stroke-width="1.5"/>`).join("")}`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="415" height="271" viewBox="0 0 415 271">
    <g font-family="Roboto" font-size="10" fill="${muted}">
      ${[0, 20, 40, 60, 80, 100].map(t => `
        <path d="M44 ${y(t/100)} H392" stroke="${grid}"/>
        <text x="36" y="${y(t/100) + 3}" text-anchor="end">${t}%</text>
        <text x="${x(t/100)}" y="259" text-anchor="middle">${t}%</text>`).join("")}
      <path d="M44 21 V241" stroke="${grid}"/>
      ${series(proposed, green, false)}${series(random, blue, true)}
    </g></svg>`;
}

export async function downloadReport(report: Report, vi: boolean): Promise<void> {
  const { result, proposed, random, publishedAt } = report;
  if (!publishedAt || report.status !== "published") throw new Error("Only published reports can be exported.");
  const excluded = excludedRuns(report, vi);
  const n = proposed.rows.length, m = proposed.first.length;
  const title = vi ? "Báo cáo hiệu quả ưu tiên" : "Prioritization Effectiveness Report";
  const proposedLabel = vi ? "Thứ tự đề xuất" : "Proposed Order";
  const randomLabel = vi ? "Thứ tự ngẫu nhiên" : "Random Order";
  const date = new Date(publishedAt).toLocaleDateString("en-GB");
  const ratio = (count: number) => `${count}/${m} = ${percent(count / m, vi)}`;
  const content: Content[] = [
    { text: title, fontSize: 21, bold: true },
    { text: vi ? `${result.name}     /     ${n} lượt chạy hợp lệ     /     ${m} loại vi phạm`
      : `${result.name}     /     Valid runs   ${n}     /     Distinct violations   ${m}`,
      fontSize: 11, color: muted, margin: [0, 5, 0, excluded ? 6 : 18] },
    ...(excluded ? [{ text: excluded, color: "#804909", margin: [0, 0, 0, 12] }] satisfies Content[] : []),
    { columnGap: 20, columns: [
      orderColumn(proposedLabel, proposed, green, vi),
      orderColumn(randomLabel, random, blue, vi),
    ] },
  ];
  if (m) {
    content.push(
      { pageBreak: "before", text: vi ? "Đường cong phát hiện tích lũy" : "Cumulative Detection Curve", bold: true, fontSize: 21 },
      { text: curveCaption(vi),
        fontSize: 11, color: muted, margin: [0, 5, 0, 24] },
      { columnGap: 22, columns: [
        table(["#", "X", "Y   " + proposedLabel, "Y   " + randomLabel], [20, 51, "*", "*"],
          proposed.curve.map((found, i) => [String(i + 1), percent((i + 1) / n, vi),
            { text: ratio(found), color: green }, { text: ratio(random.curve[i]), color: blue }]), ink),
        { width: 414, stack: [
          { text: [{ text: "——   " + proposedLabel, color: green }, { text: "          - - -   " + randomLabel, color: blue }],
            alignment: "center", bold: true, fontSize: 11 },
          { svg: curveSvg(proposed, random), width: 414 },
        ] },
      ] },
    );
  } else {
    content.push({ text: vi ? "Không phát hiện vi phạm để tính APFD hoặc vẽ đường cong."
      : "No violations were detected. APFD and the detection curve are unavailable.", margin: [0, 18, 0, 0] });
  }

  await pdfMake.createPdf({
    info: { title: title + " – " + result.name, author: "AutoScenarioX" },
    pageSize: "A4", pageOrientation: "landscape", pageMargins: [32, 52, 32, 36],
    defaultStyle: { fontSize: 9, color: ink },
    header: { columns: [
      { text: "AutoScenarioX     /     " + result.code, bold: true, color: green },
      { text: (vi ? "Ngày công bố   " : "Published   ") + date, alignment: "right", color: muted },
    ], margin: [32, 23, 32, 0] },
    footer: (page, total) => ({ columns: [
      { text: result.name }, { text: page + " / " + total, alignment: "right" },
    ], margin: [32, 8, 32, 0], color: muted }),
    content,
  }).download("APFD-" + result.code + ".pdf");
}
