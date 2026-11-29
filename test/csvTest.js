const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { parseCsv, detectCsvColumns, rowsToLeads } = require('../src/csvParser');

async function runCsvTests() {
  console.log('🧪 Starting RFC 4180 Multi-Paragraph CSV Parser Tests...\n');

  const saSolarPath = 'c:/Users/waizt/Downloads/SA Solar - Sheet3.csv';
  if (!fs.existsSync(saSolarPath)) {
    console.log('  ⚠️ SA Solar file not found at path, skipping direct file test.');
    return;
  }

  const rawCsv = fs.readFileSync(saSolarPath, 'utf8');

  // Test 1: Full parsing of SA Solar - Sheet3.csv
  console.log('Test 1: Parsing SA Solar - Sheet3.csv');
  const rows = parseCsv(rawCsv);
  assert.strictEqual(rows.length, 20, 'SA Solar CSV must parse into exactly 20 lead rows, not 100 fragmented lines!');
  console.log('  ✅ Parsed exactly 20 complete rows with multi-paragraph quoted messages intact');

  // Test 2: Auto-detection of Phone & Message columns
  console.log('Test 2: Column Auto-Detection');
  const detected = detectCsvColumns(rows);
  assert(detected.phoneCol >= 0, 'Must detect a valid phone column');
  assert.strictEqual(detected.messageCol, 8, 'Must detect Column 9 (index 8) as the custom message column');
  console.log(`  ✅ Successfully auto-detected Phone col (index ${detected.phoneCol}) and Message col (index ${detected.messageCol})`);

  // Test 3: Column Mapping & Extraction
  console.log('Test 3: Mapping Columns (Phone=9, Name=10, Message=8)');
  const leads = rowsToLeads(rows, {
    phoneCol: 9,
    nameCol: 10,
    messageCol: 8,
    hasHeader: false,
  });

  assert.strictEqual(leads.length, 20, 'Must extract exactly 20 leads');
  assert.strictEqual(leads[0].phone, '27685725825');
  assert.strictEqual(leads[0].name, 'Atlas Battery Roodepoort');
  assert(leads[0].customMessage.includes('Atlas Battery Roodepoort (Roodepoort)'));
  assert(leads[0].customMessage.includes('I\'m a web developer and digital marketer'));
  assert(leads[0].customMessage.includes('Mind if I share a quick demo'));

  // Verify all 20 leads have intact 3-paragraph messages
  leads.forEach((l, i) => {
    assert(l.phone.startsWith('27'), `Lead ${i + 1} must have South African country code`);
    const paragraphs = l.customMessage.split(/\n\s*\n/).filter(p => p.trim().length > 0);
    assert.strictEqual(paragraphs.length, 3, `Lead ${i + 1} must preserve all 3 paragraphs`);
  });
  console.log('  ✅ All 20 leads contain verified 3-paragraph messages and correct phone/name pairing');

  console.log('\n🎉 ALL MULTI-PARAGRAPH CSV TESTS PASSED!\n');
}

runCsvTests().catch(err => {
  console.error('❌ CSV Test failed:', err);
  process.exit(1);
});
