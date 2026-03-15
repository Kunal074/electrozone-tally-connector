// ⚡ ElectroZone — Tally Prime Connector
// Yeh script Tally se bills fetch karke ElectroZone server pe upload karta hai

const axios  = require("axios");
const xml2js = require("xml2js");
const cron   = require("node-cron");
const config = require("./config");

console.log(`
╔════════════════════════════════════════╗
║  ⚡ ElectroZone Tally Connector        ║
║  Store: ${config.storeName.padEnd(30)}║
║  Sync: Every 30 seconds               ║
╚════════════════════════════════════════╝
`);

// ── Tally se vouchers fetch karo ──
async function fetchTallyVouchers() {
  const xml = `
    <ENVELOPE>
      <HEADER>
        <TALLYREQUEST>Export Data</TALLYREQUEST>
      </HEADER>
      <BODY>
        <EXPORTDATA>
          <REQUESTDESC>
            <REPORTNAME>Voucher Register</REPORTNAME>
            <STATICVARIABLES>
              <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
              <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
              <SVFROMDATE>$$DAYSTART</SVFROMDATE>
              <SVTODATE>$$DAYEND</SVTODATE>
            </STATICVARIABLES>
          </REQUESTDESC>
        </EXPORTDATA>
      </BODY>
    </ENVELOPE>
  `;

  try {
    const res = await axios.post(config.tallyUrl, xml, {
      headers: { "Content-Type": "text/xml" },
      timeout: 10000,
    });
    return res.data;
  } catch (err) {
    console.error("❌ Tally connect nahi hua:", err.message);
    return null;
  }
}

// ── XML parse karo ──
async function parseVouchers(xmlData) {
  if (!xmlData) return [];

  try {
    const result   = await xml2js.parseStringPromise(xmlData, { explicitArray: false });
    const envelope = result?.ENVELOPE;
    if (!envelope) return [];

    const body     = envelope.BODY;
    const data     = body?.DATA;
    const tallymsg = data?.TALLYMESSAGE;
    if (!tallymsg) return [];

    const vouchers = Array.isArray(tallymsg.VOUCHER)
      ? tallymsg.VOUCHER
      : tallymsg.VOUCHER ? [tallymsg.VOUCHER] : [];

    return vouchers.map(v => {
      // Items parse karo
      const allLedgers = v.ALLLEDGERENTRIES?.LEDGER || v.LEDGERENTRIES?.LEDGER || [];
      const ledgers    = Array.isArray(allLedgers) ? allLedgers : [allLedgers];

      // Sales items (negative amount = customer ko diya)
      const items = ledgers
        .filter(l => Number(l.AMOUNT) < 0)
        .map(l => ({
          name:  l.LEDGERNAME || "Item",
          qty:   Number(l.BILLEDQTY) || 1,
          price: Math.abs(Number(l.AMOUNT)) / (Number(l.BILLEDQTY) || 1),
          gst:   0,
        }));

      // Party (customer) details
      const partyLedger = ledgers.find(l => Number(l.AMOUNT) > 0);
      const partyName   = v.PARTYLEDGERNAME || partyLedger?.LEDGERNAME || "Customer";

      // Phone number dhundho (Tally mein notes/narration mein hoga)
      const narration   = v.NARRATION || "";
      const phoneMatch  = narration.match(/\b\d{10}\b/);
      const phone       = phoneMatch ? phoneMatch[0] : "0000000000";

      return {
        voucherId:    v.GUID || v.VOUCHERNUMBER || `${v.DATE}-${Math.random()}`,
        voucherNumber: v.VOUCHERNUMBER || "",
        date:         v.DATE || "",
        customerName: partyName,
        customerPhone: phone,
        items:        items.length > 0 ? items : [{ name: "Sales", qty: 1, price: Math.abs(Number(v.AMOUNT) || 0), gst: 0 }],
        subtotal:     Math.abs(Number(v.AMOUNT) || 0),
        gstAmount:    0,
        discount:     0,
        totalAmount:  Math.abs(Number(v.AMOUNT) || 0),
        paymentMode:  v.VOUCHERTYPENAME === "Cash" ? "CASH" : "OTHER",
      };
    }).filter(v => v.totalAmount > 0);

  } catch (err) {
    console.error("❌ XML parse error:", err.message);
    return [];
  }
}

// ── ElectroZone server pe upload karo ──
async function syncToServer(bills) {
  if (bills.length === 0) {
    console.log("📭 Koi naya bill nahi mila");
    return;
  }

  try {
    const res = await axios.post(config.serverUrl, {
      apiKey: config.apiKey,
      bills,
    });

    const { synced } = res.data.data;
    if (synced > 0) {
      console.log(`✅ ${synced} naye bills sync ho gaye! — ${new Date().toLocaleTimeString()}`);
    } else {
      console.log(`📭 Koi naya bill nahi — ${new Date().toLocaleTimeString()}`);
    }
  } catch (err) {
    console.error("❌ Server sync error:", err.response?.data?.message || err.message);
  }
}

// ── Main Sync Function ──
async function sync() {
  console.log(`🔄 Syncing... ${new Date().toLocaleTimeString()}`);
  const xmlData = await fetchTallyVouchers();
  const bills   = await parseVouchers(xmlData);
  await syncToServer(bills);
}

// ── Startup ──
console.log("🚀 Connector start ho gaya — Tally connect ho raha hai...\n");
sync(); // Pehli baar turant chalao

// Har 30 seconds mein sync karo
cron.schedule("*/30 * * * * *", sync);

console.log("⏰ Auto-sync: Har 30 seconds mein\n");
console.log("💡 Band karna ho toh: Ctrl + C\n");
