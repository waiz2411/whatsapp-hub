const assert = require('assert');

process.env.MAIN_PHONE_NUMBER = '923473201427';
process.env.PORT = '3004';
process.env.OUTREACH_MIN_DELAY_MINUTES = '25';
process.env.OUTREACH_MAX_DELAY_MINUTES = '35';

const database = require('../src/database');
const { parseDailyLeadList, personalizeOutreachMessage, OutreachManager } = require('../src/outreachManager');

async function runOutreachTests() {
  console.log('🧪 Starting Dedicated Per-Number Daily Outreach Tests...\n');

  await database.init();

  // Test 1: Lead List Parsing (Phone & Name)
  console.log('Test 1: parseDailyLeadList');
  const rawList = `
Phone, Name
+92 300 1234567, Ali Khan
14155550199, "Sarah Connor"
+44 7911 123456, John Smith
971501234567, 
invalid-phone, Bob
923001234567, Duplicate Ali
`;

  const parsed = parseDailyLeadList(rawList);
  assert.strictEqual(parsed.length, 4, 'Should parse 4 valid unique leads');
  assert.strictEqual(parsed[0].phone, '923001234567');
  assert.strictEqual(parsed[0].name, 'Ali Khan');
  assert.strictEqual(parsed[1].phone, '14155550199');
  assert.strictEqual(parsed[1].name, 'Sarah Connor');
  assert.strictEqual(parsed[2].phone, '447911123456');
  assert.strictEqual(parsed[2].name, 'John Smith');
  assert.strictEqual(parsed[3].phone, '971501234567');
  assert.strictEqual(parsed[3].name, '');
  console.log('  ✅ parseDailyLeadList correctly extracts numbers, cleans digits, and preserves names');

  // Test 2: Message Personalization with {name}
  console.log('Test 2: personalizeOutreachMessage');
  const template = 'Hello {name}! Reaching out regarding your inquiry for {phone}.';
  const msg1 = personalizeOutreachMessage(template, parsed[0]);
  assert.strictEqual(msg1, 'Hello Ali Khan! Reaching out regarding your inquiry for 923001234567.');

  const msg2 = personalizeOutreachMessage(template, parsed[3], 'there');
  assert.strictEqual(msg2, 'Hello there! Reaching out regarding your inquiry for 971501234567.');
  console.log('  ✅ Template personalization correctly substitutes {name} and {phone}');

  // Test 3: Per-Account Queue Isolation in Database
  console.log('Test 3: Per-Account Lead Queue Isolation');
  // Clear any existing leads for test accounts 1 & 2
  await database.clearPendingOutreachLeads(1);
  await database.clearPendingOutreachLeads(2);

  // Add 2 leads to Account 1
  await database.addOutreachLeads(1, [
    { phone: '14155550111', name: 'Lead One' },
    { phone: '14155550112', name: 'Lead Two' },
  ]);

  // Add 1 lead to Account 2
  await database.addOutreachLeads(2, [
    { phone: '14155550222', name: 'Lead Three' },
  ]);

  const acc1Summary = await database.getOutreachQueueSummary(1);
  assert.strictEqual(acc1Summary.pending, 2, 'Account 1 should have 2 pending leads');

  const acc2Summary = await database.getOutreachQueueSummary(2);
  assert.strictEqual(acc2Summary.pending, 1, 'Account 2 should have 1 pending lead');

  const next1 = await database.getNextPendingOutreachLead(1);
  assert.strictEqual(next1.phone_number, '14155550111');
  assert.strictEqual(next1.account_id, 1);

  const next2 = await database.getNextPendingOutreachLead(2);
  assert.strictEqual(next2.phone_number, '14155550222');
  assert.strictEqual(next2.account_id, 2);
  console.log('  ✅ Account queues are strictly isolated per connected number');

  // Test 4: 25-35 Minute Delay Setting & Countdown Calculation
  console.log('Test 4: 25 to 35-Minute Pacing Configuration & Persistence');
  const delayMinutes = 30; // within 25 to 35 min
  const nextRunAt = new Date(Date.now() + delayMinutes * 60 * 1000).toISOString();

  await database.updateOutreachAccountState(1, {
    next_run_at: nextRunAt,
    min_delay_minutes: 25,
    max_delay_minutes: 35,
  });

  const state1 = await database.getOutreachAccountState(1);
  assert.strictEqual(state1.min_delay_minutes, 25);
  assert.strictEqual(state1.max_delay_minutes, 35);
  assert(Date.parse(state1.next_run_at) > Date.now());

  const remainingSeconds = Math.ceil((Date.parse(state1.next_run_at) - Date.now()) / 1000);
  assert(remainingSeconds > 1500 && remainingSeconds <= 2100, 'Remaining countdown should be between 25 and 35 minutes');
  console.log(`  ✅ 25-35 minute pacing persisted in SQLite with live countdown (${remainingSeconds}s remaining)`);

  // Test 5: OutreachManager controls (Pause, Resume, Clear)
  console.log('Test 5: OutreachManager Controls');
  const mockWa = {
    isAccountConnected: () => true,
    getAccountStates: () => [{ id: 1, name: 'Business #1', phoneNumber: '14155550001' }],
    sendMessageToPhone: async () => ({ id: 1 }),
  };
  const manager = new OutreachManager(mockWa);

  // Test Pause
  await manager.pauseAccount(1);
  let status = await manager.getAccountStatus(1);
  assert.strictEqual(status.isActive, false);
  assert.strictEqual(status.status, 'paused');

  // Test Resume
  await manager.resumeAccount(1);
  status = await manager.getAccountStatus(1);
  assert.strictEqual(status.isActive, true);

  // Test Clear Queue
  await manager.clearQueue(1);
  status = await manager.getAccountStatus(1);
  assert.strictEqual(status.summary.pending, 0);
  console.log('  ✅ Pause, Resume, and Clear Queue work as expected');

  // Test 6: Custom Message Parsing and Database Queue Persistence
  console.log('Test 6: Custom Message Support in Daily Outreach');
  await database.clearPendingOutreachLeads(3);
  const leadsArray = [
    { phone: '+92 300 9876543', name: 'Zeeshan', customMessage: 'Special custom offer for Zeeshan' },
    { phone: '14155550199', name: 'Diana', custom_message: 'Exclusive custom invite for Diana' },
    { phone: '447911123456', name: 'Arthur' }, // no custom message
  ];
  const parsedArray = parseDailyLeadList(leadsArray);
  assert.strictEqual(parsedArray.length, 3, 'Should parse 3 leads from array');
  assert.strictEqual(parsedArray[0].customMessage, 'Special custom offer for Zeeshan');
  assert.strictEqual(parsedArray[1].customMessage, 'Exclusive custom invite for Diana');
  assert.strictEqual(parsedArray[2].customMessage, '');

  await database.addOutreachLeads(3, parsedArray);
  const nextLeadWithCustom = await database.getNextPendingOutreachLead(3);
  assert.strictEqual(nextLeadWithCustom.phone_number, '923009876543');
  assert.strictEqual(nextLeadWithCustom.custom_message, 'Special custom offer for Zeeshan');

  await database.clearPendingOutreachLeads(3);
  console.log('  ✅ Custom messages per lead are parsed, persisted, and retrieved correctly');

  // Test 7: Multi-paragraph CSV parsing with custom column mapping
  console.log('Test 7: Multi-Paragraph CSV Parsing & Column Mapping (SA Solar test)');
  const sampleMultiParagraphCsv = `
40,4.7,75 Progress Rd,Roodepoort,,ZA,,"27685725825, Atlas Battery Roodepoort","Hello, I found Atlas Battery Roodepoort (Roodepoort) on Google Maps and saw that you don't have a website listed yet.

I'm a web developer and digital marketer. I create clean websites that showcase your work and make it easy to ask for quotes.

A solid website paired with targeted Facebook & Instagram ads can really boost your daily inquiries. Mind if I share a quick demo?",+27 68 572 5825,Atlas Battery Roodepoort,Car battery store
3943,3.7,279 Inanda Rd,Durban,,ZA,,"27652557011, Bright City Lights","Hey, I was browsing businesses around Durban on Google Maps and noticed you don't have a website up yet.

I help service businesses grow online with modern websites.

Would you be interested in seeing a quick mockup?",+27 65 255 7011,Bright City Lights,Lighting store
`.trim();

  const saLeads = parseDailyLeadList(sampleMultiParagraphCsv, {
    phoneCol: 9,
    nameCol: 10,
    messageCol: 8,
    hasHeader: false,
  });

  assert.strictEqual(saLeads.length, 2, 'Should parse 2 leads without splitting on multiline paragraphs');
  assert.strictEqual(saLeads[0].phone, '27685725825');
  assert.strictEqual(saLeads[0].name, 'Atlas Battery Roodepoort');
  assert(saLeads[0].customMessage.includes('clean websites'));
  assert(saLeads[0].customMessage.includes('\n\n'), 'Should preserve multiline paragraph breaks');

  assert.strictEqual(saLeads[1].phone, '27652557011');
  assert.strictEqual(saLeads[1].name, 'Bright City Lights');
  assert(saLeads[1].customMessage.includes('Durban on Google Maps'));
  console.log('  ✅ Multi-paragraph messages inside quoted fields are parsed cleanly with all paragraphs preserved');

  console.log('\n🎉 ALL DEDICATED OUTREACH TESTS PASSED!\n');
  process.exit(0);
}

runOutreachTests().catch((err) => {
  console.error('❌ Tests failed:', err);
  process.exit(1);
});
