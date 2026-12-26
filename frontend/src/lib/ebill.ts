import type { Order, TrustReceiptPayload } from "./api";

export interface EBillItem {
  dishId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

/** Clean invoice/receipt payload — strictly excludes Safety Checks, TTL, and guardrail text. */
export interface EBillData {
  orderId: string;
  restaurantName: string;
  dateLabel: string;
  status: string;
  deliveryAddress: string;
  items: EBillItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
}

export function padEBillQty(qty: number): string {
  return String(Math.max(0, qty)).padStart(2, "0");
}

function formatInvoiceTimestamp(rawIso?: string | null): string {
  const dt = rawIso ? new Date(rawIso) : new Date();
  if (Number.isNaN(dt.getTime())) {
    return new Date().toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }
  return dt.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function sanitizeFileId(orderId: string): string {
  return orderId.replace(/[^a-zA-Z0-9_-]/g, "") || "invoice";
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Map a historical or active `Order` into clean e-Bill data (zero safety checks). */
export function ebillFromOrder(order: Order): EBillData {
  const items: EBillItem[] = (order.items ?? []).map((item) => {
    const qty = Number(item.quantity ?? 1);
    const unitPrice = Number(item.unit_price ?? 0);
    const lineTotal = Number(item.line_total ?? unitPrice * qty);
    return {
      dishId: String(item.dish_id ?? ""),
      name: String(item.dish_name ?? item.name ?? "Item"),
      quantity: qty,
      unitPrice,
      lineTotal,
    };
  });
  const computedSubtotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
  const subtotal =
    typeof order.subtotal === "number" && Number.isFinite(order.subtotal)
      ? order.subtotal
      : computedSubtotal;
  const deliveryFee =
    typeof order.delivery_fee === "number" && Number.isFinite(order.delivery_fee)
      ? order.delivery_fee
      : Math.max(0, Number(order.total ?? subtotal) - subtotal);
  const total =
    typeof order.total === "number" && Number.isFinite(order.total)
      ? order.total
      : subtotal + deliveryFee;

  return {
    orderId: order.order_id,
    restaurantName: order.restaurant_name,
    dateLabel: formatInvoiceTimestamp(order.placed_at),
    status: String(order.status ?? "PLACED").replace(/_/g, " "),
    deliveryAddress: order.delivery_address || "On file",
    items,
    subtotal,
    deliveryFee,
    total,
  };
}

/** Map a placed `TrustReceiptPayload` (and optional matching `Order`) into clean e-Bill data. */
export function ebillFromReceipt(
  receipt: TrustReceiptPayload,
  matchedOrder?: Order | null,
): EBillData {
  if (matchedOrder) {
    return ebillFromOrder(matchedOrder);
  }
  const items: EBillItem[] = (receipt.items ?? []).map((item) => {
    const qty = Number(item.quantity ?? 1);
    const unitPrice = Number(item.unit_price ?? 0);
    const lineTotal = Number(item.line_total ?? unitPrice * qty);
    return {
      dishId: String(item.dish_id ?? ""),
      name: String(item.name ?? "Item"),
      quantity: qty,
      unitPrice,
      lineTotal,
    };
  });
  const computedSubtotal = items.reduce((sum, i) => sum + i.lineTotal, 0);
  const subtotal =
    typeof receipt.subtotal === "number" && Number.isFinite(receipt.subtotal)
      ? receipt.subtotal
      : computedSubtotal;
  const deliveryFee =
    typeof receipt.delivery_fee === "number" && Number.isFinite(receipt.delivery_fee)
      ? receipt.delivery_fee
      : 0;
  const total =
    typeof receipt.total === "number" && Number.isFinite(receipt.total)
      ? receipt.total
      : subtotal + deliveryFee;

  return {
    orderId: receipt.confirmation_id,
    restaurantName: receipt.restaurant_name,
    dateLabel: formatInvoiceTimestamp(null),
    status: "PLACED",
    deliveryAddress: receipt.delivery_address || "On file",
    items,
    subtotal,
    deliveryFee,
    total,
  };
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (ctx.measureText(word).width <= maxWidth) {
        current = word;
      } else {
        // Hard-break unusually long tokens (e.g., unbroken reference IDs).
        let chunk = "";
        for (const ch of word) {
          if (ctx.measureText(chunk + ch).width <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        current = chunk;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

const MONO_STACK =
  '"JetBrains Mono", "Cascadia Mono", Consolas, "Courier New", monospace';

/**
 * Render a crisp 2x Retina cream thermal receipt (`#FAF7F0`) onto an offscreen canvas
 * and trigger an immediate 1-click download as `twiggy-ebill-<orderId>.png`.
 * Strictly excludes Safety Checks, diet/allergen lines, TTL, and guardrail text.
 */
export function downloadEBillImage(data: EBillData): void {
  if (typeof document === "undefined") return;

  const scale = 2;
  const outerPad = 20;
  const paperW = 400;
  const innerPadX = 28;
  const contentW = paperW - innerPadX * 2;
  const toothW = 16;
  const toothH = 9;
  const qtyColW = 38;
  const amtColW = 86;
  const itemColW = contentW - qtyColW - amtColW - 12;

  // Measure wrapped text height on a scratch canvas first so tall invoices never clip.
  const scratch = document.createElement("canvas");
  const mctx = scratch.getContext("2d");
  if (!mctx) return;

  mctx.font = `600 12px ${MONO_STACK}`;
  const addrLines = wrapText(mctx, data.deliveryAddress, contentW - 118);

  mctx.font = `500 12px ${MONO_STACK}`;
  const itemLayouts = data.items.map((item) => {
    const label = item.dishId ? `${item.name} (${item.dishId})` : item.name;
    return { item, lines: wrapText(mctx, label, itemColW) };
  });
  const totalItemRowsH = itemLayouts.reduce(
    (sum, entry) => sum + Math.max(1, entry.lines.length) * 18 + 8,
    0,
  );

  const paperTopY = outerPad + toothH;
  let calcH = 0;
  calcH += 24; // top padding
  calcH += 18; // TWIGGY GENIE
  calcH += 18; // E-BILL / ORDER INVOICE
  calcH += 34; // restaurant name
  calcH += 22; // divider
  calcH += 20; // ORDER ID
  calcH += 20; // DATE / TIME
  calcH += 20; // STATUS
  calcH += Math.max(1, addrLines.length) * 17 + 8; // ADDRESS
  calcH += 18; // divider
  calcH += 22; // QTY / ITEM / AMT header
  calcH += totalItemRowsH; // items
  calcH += 18; // divider
  calcH += 20; // SUBTOTAL
  calcH += 22; // DELIVERY
  calcH += 12; // thin dashed line
  calcH += 30; // TOTAL
  calcH += 22; // divider
  calcH += 28; // thank you footer
  calcH += 18; // bottom padding

  const paperH = calcH;
  const totalW = paperW + outerPad * 2;
  const totalH = paperH + outerPad * 2 + toothH * 2;

  const canvas = document.createElement("canvas");
  canvas.width = totalW * scale;
  canvas.height = totalH * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.scale(scale, scale);

  // Clean subtle backdrop framing the serrated paper edges.
  ctx.fillStyle = "#111216";
  ctx.fillRect(0, 0, totalW, totalH);

  // Draw cream serrated receipt silhouette (#FAF7F0).
  const px0 = outerPad;
  const px1 = outerPad + paperW;
  const py0 = paperTopY;
  const py1 = paperTopY + paperH;

  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.42)";
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = "#FAF7F0";
  ctx.beginPath();
  ctx.moveTo(px0, py0);
  const teethCount = Math.floor(paperW / toothW);
  const actualToothW = paperW / teethCount;
  for (let i = 0; i < teethCount; i += 1) {
    const tx = px0 + i * actualToothW;
    ctx.lineTo(tx + actualToothW / 2, py0 - toothH);
    ctx.lineTo(tx + actualToothW, py0);
  }
  ctx.lineTo(px1, py1);
  for (let i = teethCount; i > 0; i -= 1) {
    const tx = px0 + i * actualToothW;
    ctx.lineTo(tx - actualToothW / 2, py1 + toothH);
    ctx.lineTo(tx - actualToothW, py1);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Signature subtle 3px top accent bar (emerald -> Twiggy orange).
  const accentGrad = ctx.createLinearGradient(px0, py0, px1, py0);
  accentGrad.addColorStop(0, "#10B981");
  accentGrad.addColorStop(0.55, "#FC8019");
  accentGrad.addColorStop(1, "#FF5200");
  ctx.fillStyle = accentGrad;
  ctx.fillRect(px0, py0, paperW, 3);

  const leftX = px0 + innerPadX;
  const rightX = px1 - innerPadX;
  const centerX = px0 + paperW / 2;

  const drawDashedRule = (yPos: number, alpha = 0.28) => {
    ctx.save();
    ctx.strokeStyle = `rgba(26, 27, 30, ${alpha})`;
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(leftX, yPos);
    ctx.lineTo(rightX, yPos);
    ctx.stroke();
    ctx.restore();
  };

  let y = py0 + 28;

  // Brand header
  ctx.textAlign = "center";
  ctx.fillStyle = "#5C594F";
  ctx.font = `700 11px ${MONO_STACK}`;
  ctx.fillText("TWIGGY GENIE", centerX, y);
  y += 16;

  ctx.fillStyle = "#7B766B";
  ctx.font = `600 9.5px ${MONO_STACK}`;
  ctx.fillText("E-BILL / ORDER INVOICE", centerX, y);
  y += 26;

  // Restaurant name (bold uppercase)
  ctx.fillStyle = "#111214";
  ctx.font = `700 16px ${MONO_STACK}`;
  const restLines = wrapText(ctx, data.restaurantName.toUpperCase(), contentW);
  ctx.fillText(restLines[0] ?? data.restaurantName.toUpperCase(), centerX, y);
  y += 16;

  drawDashedRule(y);
  y += 20;

  // Metadata rows
  const drawMetaRow = (label: string, value: string, valueLines?: string[]) => {
    ctx.textAlign = "left";
    ctx.fillStyle = "#6D695F";
    ctx.font = `600 10.5px ${MONO_STACK}`;
    ctx.fillText(label, leftX, y);

    ctx.textAlign = "right";
    ctx.fillStyle = "#1A1B1E";
    ctx.font = `600 11px ${MONO_STACK}`;
    if (valueLines && valueLines.length > 0) {
      valueLines.forEach((line, idx) => {
        ctx.fillText(line, rightX, y + idx * 16);
      });
      y += valueLines.length * 16 + 4;
    } else {
      ctx.fillText(value, rightX, y);
      y += 19;
    }
  };

  drawMetaRow("ORDER ID", data.orderId);
  drawMetaRow("DATE / TIME", data.dateLabel);
  drawMetaRow("STATUS", data.status.toUpperCase());
  drawMetaRow("DELIVERY ADDRESS", "", addrLines);

  y += 2;
  drawDashedRule(y);
  y += 18;

  // Table header
  ctx.fillStyle = "#6D695F";
  ctx.font = `700 10px ${MONO_STACK}`;
  ctx.textAlign = "left";
  ctx.fillText("QTY", leftX, y);
  ctx.fillText("ITEM", leftX + qtyColW, y);
  ctx.textAlign = "right";
  ctx.fillText("AMT", rightX, y);
  y += 8;
  drawDashedRule(y, 0.2);
  y += 16;

  // Item rows
  itemLayouts.forEach(({ item, lines }) => {
    ctx.textAlign = "left";
    ctx.fillStyle = "#3C3A34";
    ctx.font = `700 11.5px ${MONO_STACK}`;
    ctx.fillText(padEBillQty(item.quantity), leftX, y);

    ctx.fillStyle = "#111214";
    ctx.font = `500 11.5px ${MONO_STACK}`;
    lines.forEach((line, idx) => {
      ctx.fillText(line, leftX + qtyColW, y + idx * 17);
    });

    ctx.textAlign = "right";
    ctx.font = `700 11.5px ${MONO_STACK}`;
    ctx.fillText(`₹${item.lineTotal}`, rightX, y);

    y += Math.max(1, lines.length) * 17 + 8;
  });

  drawDashedRule(y);
  y += 20;

  // Totals
  const drawTotalRow = (label: string, val: string, bold = false) => {
    ctx.textAlign = "left";
    ctx.fillStyle = bold ? "#111214" : "#524F46";
    ctx.font = `${bold ? 700 : 500} ${bold ? 14 : 11.5}px ${MONO_STACK}`;
    ctx.fillText(label, leftX, y);

    ctx.textAlign = "right";
    ctx.fillStyle = bold ? "#111214" : "#2D2B26";
    ctx.font = `${bold ? 700 : 600} ${bold ? 14 : 11.5}px ${MONO_STACK}`;
    ctx.fillText(val, rightX, y);
    y += bold ? 24 : 19;
  };

  drawTotalRow("SUBTOTAL", `₹${data.subtotal}`);
  drawTotalRow(
    "DELIVERY",
    data.deliveryFee === 0 ? "₹0 (FREE)" : `₹${data.deliveryFee}`,
  );
  y += 2;
  drawDashedRule(y, 0.35);
  y += 20;
  drawTotalRow("TOTAL", `₹${data.total}`, true);

  y += 2;
  drawDashedRule(y);
  y += 24;

  // Clean footer
  ctx.textAlign = "center";
  ctx.fillStyle = "#5C594F";
  ctx.font = `500 10.5px ${MONO_STACK}`;
  ctx.fillText("Thank you for ordering with Twiggy Genie", centerX, y);

  const fileName = `twiggy-ebill-${sanitizeFileId(data.orderId)}.png`;
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");
}

/**
 * Open a clean, self-contained print-ready HTML invoice (`@media print`)
 * so users can print or save as PDF natively without heavy PDF dependencies.
 */
export function printEBill(data: EBillData): void {
  if (typeof window === "undefined") return;
  const win = window.open("", "_blank", "width=480,height=720");
  if (!win) return;

  const itemRowsHtml = data.items
    .map(
      (item) => `
      <tr>
        <td class="qty">${escapeHtml(padEBillQty(item.quantity))}</td>
        <td class="item">${escapeHtml(item.name)}${
          item.dishId ? ` <span class="id">(${escapeHtml(item.dishId)})</span>` : ""
        }</td>
        <td class="amt">₹${escapeHtml(String(item.lineTotal))}</td>
      </tr>`,
    )
    .join("");

  const deliveryLabel =
    data.deliveryFee === 0 ? "₹0 (FREE)" : `₹${escapeHtml(String(data.deliveryFee))}`;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Twiggy Genie e-Bill — ${escapeHtml(data.orderId)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      background: #ece7dc;
      color: #1a1b1e;
      font-family: "JetBrains Mono", "Cascadia Mono", Consolas, "Courier New", monospace;
    }
    .sheet {
      max-width: 380px;
      margin: 0 auto;
      background: #faf7f0;
      border-top: 4px solid #fc8019;
      padding: 24px 22px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.14);
    }
    .center { text-align: center; }
    .brand { font-size: 11px; font-weight: 700; letter-spacing: 0.22em; color: #5c594f; margin: 0; }
    .subtitle { font-size: 10px; font-weight: 600; letter-spacing: 0.14em; color: #7b766b; margin: 4px 0 0; }
    .store { font-size: 16px; font-weight: 700; text-transform: uppercase; margin: 10px 0 0; color: #111214; }
    hr { border: 0; border-top: 1px dashed rgba(0, 0, 0, 0.28); margin: 14px 0; }
    .meta { width: 100%; border-collapse: collapse; font-size: 11px; }
    .meta td { padding: 3px 0; vertical-align: top; }
    .meta td:first-child { color: #6d695f; width: 40%; }
    .meta td:last-child { text-align: right; font-weight: 600; color: #1a1b1e; }
    .items { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    .items th { font-size: 10px; color: #6d695f; text-align: left; padding-bottom: 6px; border-bottom: 1px dashed rgba(0, 0, 0, 0.22); }
    .items th.amt, .items td.amt { text-align: right; white-space: nowrap; }
    .items td { padding: 6px 0; vertical-align: top; }
    .items td.qty { width: 36px; font-weight: 700; color: #3c3a34; }
    .items .id { font-size: 10px; color: #6d695f; }
    .totals { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    .totals td { padding: 3px 0; }
    .totals td:last-child { text-align: right; font-weight: 600; }
    .totals tr.grand td { padding-top: 10px; border-top: 1px dashed rgba(0, 0, 0, 0.35); font-size: 14px; font-weight: 700; color: #111214; }
    .footer { font-size: 10.5px; color: #5c594f; margin-top: 6px; }
    @media print {
      body { background: #fff; padding: 0; }
      .sheet { box-shadow: none; max-width: none; border-top-color: #111; }
    }
  </style>
</head>
<body>
  <main class="sheet">
    <div class="center">
      <p class="brand">TWIGGY GENIE</p>
      <p class="subtitle">E-BILL / ORDER INVOICE</p>
      <h1 class="store">${escapeHtml(data.restaurantName)}</h1>
    </div>
    <hr />
    <table class="meta">
      <tr><td>ORDER ID</td><td>${escapeHtml(data.orderId)}</td></tr>
      <tr><td>DATE / TIME</td><td>${escapeHtml(data.dateLabel)}</td></tr>
      <tr><td>STATUS</td><td>${escapeHtml(data.status.toUpperCase())}</td></tr>
      <tr><td>DELIVERY ADDRESS</td><td>${escapeHtml(data.deliveryAddress)}</td></tr>
    </table>
    <hr />
    <table class="items">
      <thead>
        <tr><th class="qty">QTY</th><th>ITEM</th><th class="amt">AMT</th></tr>
      </thead>
      <tbody>${itemRowsHtml}</tbody>
    </table>
    <hr />
    <table class="totals">
      <tr><td>SUBTOTAL</td><td>₹${escapeHtml(String(data.subtotal))}</td></tr>
      <tr><td>DELIVERY</td><td>${deliveryLabel}</td></tr>
      <tr class="grand"><td>TOTAL</td><td>₹${escapeHtml(String(data.total))}</td></tr>
    </table>
    <hr />
    <p class="center footer">Thank you for ordering with Twiggy Genie</p>
  </main>
  <script>window.addEventListener("load", function() { window.print(); });</script>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}
