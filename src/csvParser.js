/**
 * RFC 4180 compliant CSV / TSV Parser
 * Handles multiline quoted fields (paragraphs with newlines inside quotes),
 * escaped quotes (""), and auto-detection for Phone, Name, and Message columns.
 */

function cleanPhoneNumber(phone) {
  if (!phone) return '';
  return String(phone).replace(/[^0-9]/g, '');
}

/**
 * Parses raw CSV or TSV text into an array of rows, where each row is an array of cell strings.
 * Preserves newlines and whitespace within quoted cells.
 */
function parseCsv(text) {
  if (!text || typeof text !== 'string') return [];
  const rows = [];
  let row = [];
  let currentVal = '';
  let inQuotes = false;
  let i = 0;
  const len = text.length;

  while (i < len) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        // Escaped quote: "" -> "
        currentVal += '"';
        i += 2;
        continue;
      }
      inQuotes = !inQuotes;
      i++;
      continue;
    }

    if (!inQuotes && (char === ',' || char === '\t')) {
      row.push(currentVal.trim());
      currentVal = '';
      i++;
      continue;
    }

    if (!inQuotes && (char === '\r' || char === '\n')) {
      if (char === '\r' && nextChar === '\n') {
        i++; // skip \n of \r\n
      }
      row.push(currentVal.trim());
      currentVal = '';
      // Only record rows that have at least one cell with content
      if (row.length > 1 || (row.length === 1 && row[0] !== '')) {
        rows.push(row);
      }
      row = [];
      i++;
      continue;
    }

    currentVal += char;
    i++;
  }

  // Push trailing cell & row if present
  if (currentVal !== '' || row.length > 0) {
    row.push(currentVal.trim());
    if (row.length > 1 || (row.length === 1 && row[0] !== '')) {
      rows.push(row);
    }
  }

  return rows;
}

/**
 * Automatically inspects CSV rows and detects likely columns for Phone, Custom Message, and Name.
 */
function detectCsvColumns(rows) {
  if (!rows || rows.length === 0) {
    return { phoneCol: -1, nameCol: -1, messageCol: -1, hasHeader: false, columnPreviews: [] };
  }

  const maxCols = Math.max(...rows.map((r) => r.length));
  const columnPreviews = [];

  // Check if row 0 looks like a header
  const row0 = rows[0] || [];
  let hasHeader = false;
  let headerConfidence = 0;

  for (let c = 0; c < row0.length; c++) {
    const val = (row0[c] || '').toLowerCase().trim();
    if (val.includes('phone') || val.includes('mobile') || val.includes('num') || val.includes('tel')) {
      headerConfidence += 2;
    }
    if (val.includes('msg') || val.includes('message') || val.includes('body') || val.includes('text') || val.includes('content')) {
      headerConfidence += 2;
    }
    if (val.includes('name') || val.includes('contact') || val.includes('business')) {
      headerConfidence += 2;
    }
    // If row0 column has clean phone length >= 7 and starts with + or looks like a real phone number, it's NOT a header
    const digits = cleanPhoneNumber(row0[c]);
    if (digits.length >= 8 && (row0[c].startsWith('+') || /^\d{8,15}$/.test(row0[c].replace(/\s/g, '')))) {
      headerConfidence -= 5;
    }
  }

  hasHeader = headerConfidence >= 2;

  const dataRows = hasHeader ? rows.slice(1) : rows;
  const sampleRows = dataRows.slice(0, 15);

  const phoneScores = new Array(maxCols).fill(0);
  const messageScores = new Array(maxCols).fill(0);
  const nameScores = new Array(maxCols).fill(0);

  // Score each column
  for (let c = 0; c < maxCols; c++) {
    let sampleVal = '';
    for (const r of dataRows) {
      if (r[c] && r[c].trim().length > 0) {
        sampleVal = r[c].trim();
        break;
      }
    }
    columnPreviews.push({ colIndex: c, preview: sampleVal });

    // Inspect values across sample rows
    let phoneMatchCount = 0;
    let avgLen = 0;
    let newlineCount = 0;
    let urlCount = 0;
    let totalNonEmpty = 0;

    for (const r of sampleRows) {
      const cell = r[c] || '';
      if (!cell.trim()) continue;
      totalNonEmpty++;
      const digits = cleanPhoneNumber(cell);
      const hasLetters = /[a-zA-Z]/.test(cell);
      const isPurePhone = digits.length >= 7 && digits.length <= 16 && !hasLetters;
      if (isPurePhone) phoneMatchCount++;

      avgLen += cell.length;
      if (cell.includes('\n')) newlineCount++;
      if (cell.includes('http://') || cell.includes('https://') || cell.includes('www.')) urlCount++;
    }

    if (totalNonEmpty > 0) {
      avgLen = avgLen / totalNonEmpty;
      const phoneRatio = phoneMatchCount / totalNonEmpty;

      // Phone score: prefer pure phone numbers (no letters, standard phone length)
      phoneScores[c] = phoneRatio * 150;
      if (hasHeader) {
        const h = (row0[c] || '').toLowerCase();
        if (h.includes('phone') || h.includes('mobile') || h.includes('num') || h.includes('tel')) phoneScores[c] += 50;
      }

      // Message score: long texts, multiple sentences, paragraphs with newlines
      if (urlCount === 0) {
        messageScores[c] = avgLen;
        if (newlineCount > 0) messageScores[c] += 300;
        if (avgLen > 60) messageScores[c] += 150;
      }
      if (hasHeader) {
        const h = (row0[c] || '').toLowerCase();
        if (h.includes('msg') || h.includes('message') || h.includes('body') || h.includes('text')) messageScores[c] += 200;
      }

      // Name score: reasonable length (2 to 50 chars), no newlines, no URLs, not pure digits, not an address
      if (urlCount === 0 && newlineCount === 0 && phoneRatio < 0.2) {
        if (avgLen >= 2 && avgLen <= 55) {
          nameScores[c] = 50;
          // De-prioritize street addresses or ratings
          let looksLikeAddressOrRating = false;
          for (const r of sampleRows) {
            const val = r[c] || '';
            if (/\b(rd|road|st|street|ave|avenue|dr|drive|bvd|boulevard|lane|ln)\b/i.test(val) || /^\d+(\.\d+)?$/.test(val)) {
              looksLikeAddressOrRating = true;
              break;
            }
          }
          if (looksLikeAddressOrRating) {
            nameScores[c] = 10;
          } else {
            nameScores[c] = 80;
          }
        }
      }
      if (hasHeader) {
        const h = (row0[c] || '').toLowerCase();
        if (h.includes('name') || h.includes('contact') || h.includes('business') || h.includes('company') || h.includes('title')) nameScores[c] += 120;
      }
    }
  }

  // Best phone column (must score > 30)
  let bestPhoneCol = -1;
  let maxPhoneScore = 30;
  for (let c = 0; c < maxCols; c++) {
    if (phoneScores[c] > maxPhoneScore) {
      maxPhoneScore = phoneScores[c];
      bestPhoneCol = c;
    }
  }

  // Best message column (must score > 50 and not be phone column)
  let bestMsgCol = -1;
  let maxMsgScore = 50;
  for (let c = 0; c < maxCols; c++) {
    if (c !== bestPhoneCol && messageScores[c] > maxMsgScore) {
      maxMsgScore = messageScores[c];
      bestMsgCol = c;
    }
  }

  // Best name column (not phone, not message)
  let bestNameCol = -1;
  let maxNameScore = 20;
  for (let c = 0; c < maxCols; c++) {
    if (c !== bestPhoneCol && c !== bestMsgCol && nameScores[c] > maxNameScore) {
      maxNameScore = nameScores[c];
      bestNameCol = c;
    }
  }

  return {
    phoneCol: bestPhoneCol,
    nameCol: bestNameCol,
    messageCol: bestMsgCol,
    hasHeader,
    columnPreviews,
  };
}

/**
 * Extracts leads from parsed CSV rows using the mapped columns.
 */
function rowsToLeads(rows, { phoneCol, nameCol, messageCol, hasHeader }) {
  if (!rows || rows.length === 0) return [];
  const startIdx = hasHeader ? 1 : 0;
  const leads = [];
  const seen = new Set();

  for (let i = startIdx; i < rows.length; i++) {
    const row = rows[i];
    if (!row || row.length === 0) continue;

    const rawPhone = phoneCol >= 0 && row[phoneCol] ? row[phoneCol] : '';
    const cleanPhone = cleanPhoneNumber(rawPhone);

    if (cleanPhone.length >= 7 && cleanPhone.length <= 16) {
      if (!seen.has(cleanPhone)) {
        seen.add(cleanPhone);
        const name = nameCol >= 0 && row[nameCol] ? row[nameCol].trim() : '';
        const customMessage = messageCol >= 0 && row[messageCol] ? row[messageCol].trim() : '';

        leads.push({
          phone: cleanPhone,
          name: name,
          customMessage: customMessage || null,
        });
      }
    }
  }

  return leads;
}

module.exports = {
  cleanPhoneNumber,
  parseCsv,
  detectCsvColumns,
  rowsToLeads,
};
