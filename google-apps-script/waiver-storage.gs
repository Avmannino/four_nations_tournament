/**
 * Saves signed waivers to Google Drive. This runs in Google Apps Script, not on the website.
 *
 * For each waiver it creates a PDF (full waiver text, names, signature, date and time) in a private
 * Drive folder, adds a row to a log spreadsheet, and emails the parent a copy.
 *
 * First-time setup: run setup() once, then deploy as a web app (Execute as: Me, Who has access: Anyone)
 * and paste the web app URL into SAVE_URL in src/WaiverForm.jsx.
 * After editing this script: Deploy > Manage deployments > Edit > New version. The URL stays the same.
 * If the form's fields changed too, do that before publishing the website, or waivers won't save.
 */

// Raise this only when the form's fields change. Opening the web app URL shows which version is live.
const VERSION = 3;

// The waiver text is read from the live page, so each PDF holds the wording families see there.
const WAIVER_URL = 'https://avmannino.github.io/four_nations_tournament/waiver.html';
const EVENT_NAME = 'Future Stars Four Nations Youth Games';
const TIME_ZONE = 'America/New_York';
const MAX_PER_DAY = 500; // Stops junk submissions from filling the Drive.
// Keep this the same as the checkbox wording in src/WaiverForm.jsx.
const CONFIRMATION = 'I confirm that I am the player’s parent or legal guardian and have read, understood and agree to the tournament waiver and terms and conditions.';
const LOG_TAB = 'Waivers v' + VERSION;
const LOG_HEADERS = ['Signed at', 'Player', 'Parent or guardian', 'Email', 'Phone', 'Address', 'Emergency contact', 'Signature', 'PDF', 'Copy emailed', 'Reference'];
const EMAILED_COLUMN = LOG_HEADERS.indexOf('Copy emailed') + 1;

// Run once from the editor. Creates the private folder and the log spreadsheet inside it.
function setup() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('FOLDER_ID')) {
    console.log('Already set up: ' + DriveApp.getFolderById(props.getProperty('FOLDER_ID')).getUrl());
    return;
  }
  const folder = DriveApp.createFolder('Four Nations Signed Waivers');
  const log = SpreadsheetApp.create('Four Nations Waiver Log');
  DriveApp.getFileById(log.getId()).moveTo(folder);
  log.getSheets()[0].setName(LOG_TAB).appendRow(LOG_HEADERS).setFrozenRows(1);
  props.setProperties({ FOLDER_ID: folder.getId(), LOG_ID: log.getId() });
  console.log('Setup complete. Your waiver folder: ' + folder.getUrl());
}

// Opening the web app URL in a browser shows this, which confirms that it is deployed.
function doGet() {
  return ContentService.createTextOutput('Waiver storage is running (version ' + VERSION + ').');
}

// Receives a signed waiver from the website.
function doPost(e) {
  try {
    return reply(saveWaiver(readEntry(JSON.parse(e.postData.contents))));
  } catch (error) {
    console.error(error);
    return reply({ ok: false });
  }
}

function reply(result) {
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

// Checks every field and throws if anything is missing or malformed.
function readEntry(data) {
  const text = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  const entry = {
    player: text(data.playerName),
    guardian: text(data.guardianName),
    email: text(data.email),
    phone: text(data.phone),
    address: text(data.address),
    emergencyContact: text(data.emergencyContact),
    typed: data.typed === true,
    image: String(data.signature || ''),
    reference: String(data.reference || ''),
  };
  const isFullName = (name) => /^\S+ \S/.test(name) && name.length <= 120;
  const hasPhone = (value) => value.replace(/\D/g, '').length >= 10 && value.length <= 200;
  if (!isFullName(entry.player)) throw new Error('Invalid player name');
  if (!isFullName(entry.guardian)) throw new Error('Invalid guardian name');
  if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(entry.email) || entry.email.length > 200) throw new Error('Invalid email');
  if (!hasPhone(entry.phone)) throw new Error('Invalid phone');
  if (!entry.address || entry.address.length > 200) throw new Error('Invalid address');
  if (!/\p{L}/u.test(entry.emergencyContact) || !hasPhone(entry.emergencyContact)) throw new Error('Invalid emergency contact');
  if (data.agreed !== true) throw new Error('Agreement not confirmed');
  if (!/^w-[a-z0-9]{10,40}$/.test(entry.reference)) throw new Error('Invalid reference');
  if (!entry.typed && (entry.image.length > 400000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(entry.image))) throw new Error('Invalid signature');
  return entry;
}

// Each version of the form's fields logs to its own tab, so rows logged earlier stay under their own headings.
function openLog(props) {
  const book = SpreadsheetApp.openById(props.getProperty('LOG_ID'));
  const existing = book.getSheetByName(LOG_TAB);
  if (existing) return existing;
  const log = book.insertSheet(LOG_TAB, 0);
  log.appendRow(LOG_HEADERS).setFrozenRows(1);
  return log;
}

function saveWaiver(entry) {
  const props = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const log = openLog(props);

    // The same submission sent twice, such as a retry after a dropped connection, is saved only once.
    const saved = log.createTextFinder(entry.reference).matchEntireCell(true).findNext();
    if (saved) return { ok: true, emailed: log.getRange(saved.getRow(), EMAILED_COLUMN).getValue() === 'Yes' };

    const now = new Date();
    countTowardsDailyLimit(props, now);

    const pdf = createPdf(entry, now);
    const file = DriveApp.getFolderById(props.getProperty('FOLDER_ID')).createFile(pdf);
    log.appendRow([
      now, cell(entry.player), cell(entry.guardian), cell(entry.email), cell(entry.phone), cell(entry.address),
      cell(entry.emergencyContact), entry.typed ? 'Typed' : 'Drawn', file.getUrl(), 'No', entry.reference,
    ]);
    const row = log.getLastRow();

    const emailed = emailCopy(entry, pdf);
    if (emailed) log.getRange(row, EMAILED_COLUMN).setValue('Yes');
    return { ok: true, emailed: emailed };
  } finally {
    lock.releaseLock();
  }
}

function countTowardsDailyLimit(props, now) {
  const today = Utilities.formatDate(now, TIME_ZONE, 'yyyy-MM-dd');
  const [day, total] = (props.getProperty('DAILY_COUNT') || '').split('|');
  const count = day === today ? Number(total) : 0;
  if (count >= MAX_PER_DAY) throw new Error('Daily limit reached');
  props.setProperty('DAILY_COUNT', today + '|' + (count + 1));
}

function createPdf(entry, now) {
  const page = UrlFetchApp.fetch(WAIVER_URL).getContentText('UTF-8');
  const waiver = /<main[^>]*>([\s\S]*?)<div id="waiver-form"/.exec(page);
  if (!waiver) throw new Error('Could not find the waiver text at ' + WAIVER_URL);

  const signature = entry.typed
    ? '<p style="font-size:20pt;font-style:italic;margin:4pt 0">' + escapeHtml(entry.guardian) + '</p><p>(Signed with typed name)</p>'
    : '<p><img src="' + entry.image + '" width="300" height="90"></p>';
  const html = '<html><head><meta charset="UTF-8"><style>'
    + 'body{font-family:Arial,sans-serif;font-size:10pt;line-height:1.4}'
    + '.organizers,.event{margin:0 0 4pt;text-align:center;font-weight:bold}.organizers{font-size:17pt}.event{font-size:12pt}'
    + 'h1,h2{color:#1f4e79}h1{font-size:11pt;text-align:center}h2{font-size:13pt;margin-top:18pt;border-bottom:1px solid #1f4e79}h3{font-size:10pt}'
    + '.warning{color:#c00000}'
    + '.signed{margin-top:16pt;padding-top:10pt;border-top:1px solid #888;page-break-inside:avoid}'
    + '</style></head><body>' + waiver[1]
    + '<div class="signed">'
    + '<p>&#10003; ' + escapeHtml(CONFIRMATION) + '</p>'
    + '<p><b>Player:</b> ' + escapeHtml(entry.player) + '</p>'
    + '<p><b>Parent or legal guardian:</b> ' + escapeHtml(entry.guardian) + '</p>'
    + '<p><b>Email:</b> ' + escapeHtml(entry.email) + '</p>'
    + '<p><b>Phone:</b> ' + escapeHtml(entry.phone) + '</p>'
    + '<p><b>Address:</b> ' + escapeHtml(entry.address) + '</p>'
    + '<p><b>Emergency contact name &amp; phone:</b> ' + escapeHtml(entry.emergencyContact) + '</p>'
    + '<p><b>Electronic signature:</b></p>' + signature
    + '<p><b>Signed:</b> ' + Utilities.formatDate(now, TIME_ZONE, "MMMM d, yyyy 'at' h:mm a z") + '</p>'
    + '<p><b>Reference:</b> ' + entry.reference + '</p>'
    + '</div></body></html>';

  const fileName = entry.player.replace(/[\\/:*?"<>|]/g, '') + ' - Signed Waiver - ' + Utilities.formatDate(now, TIME_ZONE, 'yyyy-MM-dd') + '.pdf';
  return Utilities.newBlob(html, 'text/html', 'waiver.html').getAs('application/pdf').setName(fileName);
}

// The waiver is already saved by this point, so a failed email is recorded in the log, not treated as an error.
function emailCopy(entry, pdf) {
  try {
    MailApp.sendEmail({
      to: entry.email,
      name: EVENT_NAME,
      subject: 'Your signed waiver: ' + EVENT_NAME,
      body: 'Thank you. A copy of the signed tournament waiver for ' + entry.player + ' is attached for your records.\n\n'
        + 'Signing the waiver does not complete registration. If you have not registered yet, please return to the waiver page and continue to registration.',
      attachments: [pdf],
    });
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

// Keeps text exactly as typed in the spreadsheet, so it can't run as a formula or lose leading zeros.
function cell(value) {
  return /^[=+\-@\d]/.test(value) ? "'" + value : value;
}

function escapeHtml(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
