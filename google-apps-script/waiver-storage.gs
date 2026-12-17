/**
 * Saves signed waivers to Google Drive. This runs in Google Apps Script, not on the website.
 *
 * For each waiver it creates a PDF (full waiver text and the completed signature page) in a private
 * Drive folder, adds a row to a log spreadsheet, and emails the signer a copy.
 *
 * First-time setup: run setup() once, then deploy as a web app (Execute as: Me, Who has access: Anyone)
 * and paste the web app URL into SAVE_URL in src/WaiverForm.jsx.
 * After editing this script: Deploy > Manage deployments > Edit > New version. The URL stays the same.
 * If the form's fields changed too, do that before publishing the website, or waivers won't save.
 */

// Opening the web app URL shows this number. Raise it when the form's fields change, to confirm which version is live.
const VERSION = 2;

// The waiver text is read from the live page, so each PDF holds the wording families see there.
const WAIVER_URL = 'https://avmannino.github.io/four_nations_tournament/waiver.html';
const EVENT_NAME = 'Future Stars Four Nations Youth Games';
const TIME_ZONE = 'America/New_York';
const MAX_PER_DAY = 500; // Stops junk submissions from filling the Drive.
const LOG_TAB = 'Signed waivers';
const LOG_HEADERS = [
  'Signed at', 'Name', 'Signing as', 'Email', 'Phone', 'Address',
  'Minor 1', 'Minor 1 date of birth', 'Minor 2', 'Minor 2 date of birth', 'Minor 3', 'Minor 3 date of birth',
  'Emergency contact', 'Signature', 'PDF', 'Copy emailed', 'Reference',
];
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
    name: text(data.name),
    email: text(data.email),
    phone: text(data.phone),
    address: text(data.address),
    asAdult: data.asAdult === true,
    asGuardian: data.asGuardian === true,
    minors: (data.minors || []).map((minor) => ({ name: text(minor.name), dob: text(minor.dob) })),
    emergencyContact: text(data.emergencyContact),
    typed: data.typed === true,
    image: String(data.signature || ''),
    reference: String(data.reference || ''),
  };
  const isFullName = (name) => /^\S+ \S/.test(name) && name.length <= 120;
  const hasPhone = (value) => value.replace(/\D/g, '').length >= 10 && value.length <= 200;
  if (!isFullName(entry.name)) throw new Error('Invalid name');
  if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(entry.email) || entry.email.length > 200) throw new Error('Invalid email');
  if (!hasPhone(entry.phone)) throw new Error('Invalid phone');
  if (!entry.address || entry.address.length > 200) throw new Error('Invalid address');
  if (!entry.asAdult && !entry.asGuardian) throw new Error('Missing who they are signing as');
  if (entry.asGuardian !== (entry.minors.length > 0) || entry.minors.length > 3) throw new Error('Invalid number of minors');
  if (!entry.minors.every((minor) => isFullName(minor.name) && /^\d{4}-\d{2}-\d{2}$/.test(minor.dob))) throw new Error('Invalid minor');
  if (!/\p{L}/u.test(entry.emergencyContact) || !hasPhone(entry.emergencyContact)) throw new Error('Invalid emergency contact');
  if (!/^w-[a-z0-9]{10,40}$/.test(entry.reference)) throw new Error('Invalid reference');
  if (!entry.typed && (entry.image.length > 400000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(entry.image))) throw new Error('Invalid signature');

  // Everyone the waiver covers, for the file name and email.
  entry.covers = (entry.asAdult ? [entry.name] : []).concat(entry.minors.map((minor) => minor.name)).join(', ');
  return entry;
}

// Waivers logged before the form had all of its current fields stay on their own tab, under their own headings.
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
    const signingAs = [entry.asAdult && 'Adult participant', entry.asGuardian && 'Parent/legal guardian'].filter(Boolean).join(' and ');
    const minors = [0, 1, 2].flatMap((i) => (entry.minors[i] ? [cell(entry.minors[i].name), entry.minors[i].dob] : ['', '']));
    log.appendRow([
      now, cell(entry.name), signingAs, cell(entry.email), cell(entry.phone), cell(entry.address),
      ...minors, cell(entry.emergencyContact), entry.typed ? 'Typed' : 'Drawn', file.getUrl(), 'No', entry.reference,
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
    ? '<span style="font-size:20pt;font-style:italic">' + escapeHtml(entry.name) + '</span> (signed with typed name)'
    : '<img src="' + entry.image + '" width="300" height="90">';

  // The signature page, with the same labels in the same order as the organizers' document and the website form.
  const field = (label, value) => '<b>' + label + ':</b> ' + value;
  const box = (ticked, label) => (ticked ? '[X] ' : '[&nbsp;&nbsp;] ') + label;
  const minorRow = (i) => {
    const minor = entry.minors[i] || { name: '', dob: '' };
    const [year, month, day] = minor.dob.split('-');
    return [field('Minor ' + (i + 1) + ' Name', escapeHtml(minor.name)), field('Date of Birth', minor.dob && month + '/' + day + '/' + year)];
  };
  const rows = [
    [field('Name of Parent/Guardian or Adult Participant', escapeHtml(entry.name))],
    [field('Signature', signature), field('Date', Utilities.formatDate(now, TIME_ZONE, 'M/d/yyyy'))],
    [field('Email', escapeHtml(entry.email)), field('Phone', escapeHtml(entry.phone))],
    [field('Address', escapeHtml(entry.address))],
    [field('Signing as', box(entry.asAdult, 'Adult participant (18+)') + ' &nbsp;&nbsp; ' + box(entry.asGuardian, 'Parent/legal guardian of the minor player(s) below'))],
    minorRow(0), minorRow(1), minorRow(2),
    [field('Emergency Contact Name &amp; Phone', escapeHtml(entry.emergencyContact))],
  ];
  const table = rows.map((cells) => '<tr>' + cells.map((html) => '<td colspan="' + (3 - cells.length) + '">' + html + '</td>').join('') + '</tr>').join('');

  const html = '<html><head><meta charset="UTF-8"><style>'
    + 'body{font-family:Arial,sans-serif;font-size:10pt;line-height:1.4}'
    + '.organizers,.event{margin:0 0 4pt;text-align:center;font-weight:bold}.organizers{font-size:17pt}.event{font-size:12pt}'
    + 'h1,h2{color:#1f4e79}h1{font-size:11pt;text-align:center}h2{font-size:13pt;margin-top:18pt;border-bottom:1px solid #1f4e79}h3{font-size:10pt}'
    + '.warning{color:#c00000}'
    + '.signed{page-break-inside:avoid}.signed table{width:100%}.signed td{padding:6pt 8pt 6pt 0;vertical-align:bottom}'
    + '</style></head><body>' + waiver[1]
    + '<div class="signed"><table>' + table + '</table>'
    + '<p>Signed electronically on ' + Utilities.formatDate(now, TIME_ZONE, "MMMM d, yyyy 'at' h:mm a z") + '. Reference: ' + entry.reference + '</p>'
    + '</div></body></html>';

  const fileName = entry.covers.replace(/[\\/:*?"<>|]/g, '') + ' - Signed Waiver - ' + Utilities.formatDate(now, TIME_ZONE, 'yyyy-MM-dd') + '.pdf';
  return Utilities.newBlob(html, 'text/html', 'waiver.html').getAs('application/pdf').setName(fileName);
}

// The waiver is already saved by this point, so a failed email is recorded in the log, not treated as an error.
function emailCopy(entry, pdf) {
  try {
    MailApp.sendEmail({
      to: entry.email,
      name: EVENT_NAME,
      subject: 'Your signed waiver: ' + EVENT_NAME,
      body: 'Thank you. A copy of the signed tournament waiver for ' + entry.covers + ' is attached for your records.\n\n'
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
