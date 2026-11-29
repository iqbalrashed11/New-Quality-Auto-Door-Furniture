/**
 * Google Apps Script endpoint for the appointment form.
 *
 * Setup:
 * 1. Create a Google Sheet and copy its ID into Script Properties as
 *    APPOINTMENT_SPREADSHEET_ID.
 * 2. Add a long, unique APPOINTMENT_ADMIN_KEY Script Property (ADMIN_KEY is also accepted).
 * 3. Deploy this project as a Web App, running as you, with access set to
 *    Anyone. Visitors can submit; appointment reads require APPOINTMENT_ADMIN_KEY.
 * 4. Paste the deployed /exec URL into the admin appointment settings and
 *    enter the same admin key. Redeploy after changing this script.
 */

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const input = body.appointment || {};
    if (body.action === 'test') {
      const expectedKey = getConfiguredAdminKey_();
      if (!expectedKey || !constantTimeEquals_(String(body.adminKey || ''), expectedKey)) {
        return jsonOutput_({ ok: false, error: 'Unauthorized: check the configured APPOINTMENT_ADMIN_KEY.' });
      }
      const testId = boundedText_(body.testId || input.id, 100);
      if (!testId) return jsonOutput_({ ok: false, error: 'Missing testId for connection test.' });
      CacheService.getScriptCache().put('appointment_test_' + testId, 'received', 120);
      return jsonOutput_({ ok: true, id: testId, test: true });
    }
    if (body.action && body.action !== 'submit') {
      throw new Error('Unsupported appointment action: ' + boundedText_(body.action, 40));
    }

    const submissionId = boundedText_(input.submissionId || input.id, 120) || Utilities.getUuid();
    const appointmentDate = boundedText_(input.date, 40);
    const appointmentTime = boundedText_(input.time, 100);
    const preferredDateTime = boundedText_(input.preferredDateTime, 200);
    if ((!appointmentDate || !appointmentTime) && !preferredDateTime) {
      throw new Error('Missing required field: date/time or preferredDateTime');
    }
    const record = {
      id: boundedText_(input.id, 100) || submissionId,
      submissionId: submissionId,
      createdAt: new Date().toISOString(),
      name: requiredText_(input.name, 200, 'name'),
      phone: requiredText_(input.phone, 60, 'phone'),
      address: requiredText_(input.address, 1000, 'address'),
      service: requiredText_(input.service, 200, 'service'),
      date: appointmentDate,
      time: appointmentTime,
      preferredDateTime: preferredDateTime || [appointmentDate, appointmentTime].filter(Boolean).join(' | ')
    };

    const lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try {
      const sheet = getAppointmentSheet_();
      const cache = CacheService.getScriptCache();
      const cacheKey = submissionCacheKey_(record.submissionId);
      if (cache.get(cacheKey)) {
        return jsonOutput_({ ok: true, duplicate: true, submissionId: record.submissionId });
      }

      const submissionIdColumn = getSubmissionIdColumn_(sheet);
      const preferredDateTimeColumn = getPreferredDateTimeColumn_(sheet);
      if (findSubmissionIdRow_(sheet, record.submissionId, submissionIdColumn)) {
        cacheRecentSubmission_(cache, cacheKey);
        return jsonOutput_({ ok: true, duplicate: true, submissionId: record.submissionId });
      }

      const lastRow = sheet.getLastRow();
      const row = new Array(Math.max(10, submissionIdColumn, preferredDateTimeColumn)).fill('');
      [
        record.id, record.createdAt, record.name, record.phone,
        record.address, record.service, record.date, record.time
      ].forEach((value, index) => { row[index] = guardSheetText_(value); });
      row[submissionIdColumn - 1] = guardSheetText_(record.submissionId);
      row[preferredDateTimeColumn - 1] = guardSheetText_(record.preferredDateTime);
      const range = sheet.getRange(lastRow + 1, 1, 1, row.length);
      range.setNumberFormat('@');
      range.setValues([row]);
      cacheRecentSubmission_(cache, cacheKey);
    } finally {
      lock.releaseLock();
    }
    return jsonOutput_({ ok: true, id: record.id, submissionId: record.submissionId });
  } catch (error) {
    console.error('Appointment submission failed:', error);
    return jsonOutput_({ ok: false, error: diagnosticError_(error, 'Appointment could not be saved.') });
  }
}

function doGet(e) {
  const params = (e && e.parameter) || {};
  const callback = String(params.callback || '');
  const useJsonp = callback.length > 0;
  if (useJsonp && !/^[A-Za-z_$][0-9A-Za-z_$]{0,80}$/.test(callback)) {
    return jsonOutput_({ error: 'Invalid JSONP callback.' });
  }
  const respond = value => useJsonp ? jsonpOutput_(callback, value) : jsonOutput_(value);

  try {
    if (params.action === 'ack') {
      const submissionId = boundedText_(params.submissionId, 120);
      const cache = CacheService.getScriptCache();
      const cacheKey = submissionCacheKey_(submissionId);
      let received = !!submissionId && !!cache.get(cacheKey);
      if (!received && submissionId) {
        const sheet = getAppointmentSheet_();
        const submissionIdColumn = getSubmissionIdColumn_(sheet);
        received = !!findSubmissionIdRow_(sheet, submissionId, submissionIdColumn);
        if (received) cacheRecentSubmission_(cache, cacheKey);
      }
      return respond({ received: received });
    }

    const expectedKey = getConfiguredAdminKey_();
    if (!expectedKey || !constantTimeEquals_(String(params.adminKey || ''), expectedKey)) {
      return respond({ error: 'Unauthorized: APPOINTMENT_ADMIN_KEY (or ADMIN_KEY) is missing or incorrect.' });
    }

    if (params.action === 'test') {
      const testId = boundedText_(params.testId || params.id, 100) || Utilities.getUuid();
      CacheService.getScriptCache().put('appointment_test_' + testId, 'received', 120);
      return respond({ ok: true, test: true, testId: testId });
    }

    if (params.action === 'verify') {
      const testId = boundedText_(params.testId, 100);
      const verified = !!testId &&
        CacheService.getScriptCache().get('appointment_test_' + testId) === 'received';
      return respond({ verified: verified });
    }
    if (params.action !== 'list') {
      return respond({ error: 'Unsupported appointment action.' });
    }
    return respond({ records: readAppointments_() });
  } catch (error) {
    console.error('Appointment list could not be loaded:', error);
    return respond({ error: diagnosticError_(error, 'Appointment request could not be completed.') });
  }
}

function getConfiguredAdminKey_() {
  const properties = PropertiesService.getScriptProperties();
  return properties.getProperty('APPOINTMENT_ADMIN_KEY') ||
    properties.getProperty('ADMIN_KEY') ||
    '';
}

function getAppointmentSheet_() {
  const spreadsheetId = PropertiesService.getScriptProperties().getProperty('APPOINTMENT_SPREADSHEET_ID');
  if (!spreadsheetId) throw new Error('Missing APPOINTMENT_SPREADSHEET_ID Script Property.');
  let spreadsheet;
  try {
    spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  } catch (error) {
    throw new Error('Cannot open spreadsheet. Verify APPOINTMENT_SPREADSHEET_ID and grant the script owner access.');
  }
  const sheet = spreadsheet.getSheetByName('Appointments') || spreadsheet.insertSheet('Appointments');
  if (sheet.getLastRow() === 0) {
    const headers = [
      'id', 'createdAt', 'name', 'phone', 'address', 'service',
      'date', 'time', 'submissionId', 'preferredDateTime'
    ];
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setNumberFormat('@');
    headerRange.setValues([headers]);
  }
  return sheet;
}

function getSubmissionIdColumn_(sheet) {
  const lastColumn = Math.max(8, sheet.getLastColumn());
  const headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
  const existingColumn = headers.indexOf('submissionId');
  if (existingColumn >= 0) return existingColumn + 1;
  const submissionIdColumn = lastColumn + 1;
  const headerCell = sheet.getRange(1, submissionIdColumn, 1, 1);
  headerCell.setNumberFormat('@');
  headerCell.setValues([['submissionId']]);
  return submissionIdColumn;
}

function getPreferredDateTimeColumn_(sheet) {
  const lastColumn = Math.max(8, sheet.getLastColumn());
  const headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
  const existingColumn = headers.indexOf('preferredDateTime');
  if (existingColumn >= 0) return existingColumn + 1;
  const preferredDateTimeColumn = lastColumn + 1;
  const headerCell = sheet.getRange(1, preferredDateTimeColumn, 1, 1);
  headerCell.setNumberFormat('@');
  headerCell.setValues([['preferredDateTime']]);
  return preferredDateTimeColumn;
}

function findSubmissionIdRow_(sheet, submissionId, submissionIdColumn) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  return sheet.getRange(2, submissionIdColumn, lastRow - 1, 1)
    .createTextFinder(submissionId)
    .matchEntireCell(true)
    .findNext();
}

function submissionCacheKey_(submissionId) {
  return 'appointment_submission_' + String(submissionId || '').slice(0, 120);
}

function cacheRecentSubmission_(cache, cacheKey) {
  try {
    cache.put(cacheKey, 'saved', 21600);
  } catch (error) {
    console.warn('Could not cache recent appointment submission:', error);
  }
}

function readAppointments_() {
  const sheet = getAppointmentSheet_();
  const submissionIdColumn = getSubmissionIdColumn_(sheet);
  const preferredDateTimeColumn = getPreferredDateTimeColumn_(sheet);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const columnCount = Math.max(submissionIdColumn, preferredDateTimeColumn, sheet.getLastColumn());
  return sheet.getRange(2, 1, lastRow - 1, columnCount).getDisplayValues().map(row => ({
    id: unguardSheetText_(row[0]),
    createdAt: unguardSheetText_(row[1]),
    name: unguardSheetText_(row[2]),
    phone: unguardSheetText_(row[3]),
    address: unguardSheetText_(row[4]),
    service: unguardSheetText_(row[5]),
    date: unguardSheetText_(row[6]),
    time: unguardSheetText_(row[7]),
    submissionId: unguardSheetText_(row[submissionIdColumn - 1]),
    preferredDateTime: unguardSheetText_(row[preferredDateTimeColumn - 1])
  }));
}

function diagnosticError_(error, fallback) {
  const message = String(error && error.message ? error.message : '');
  if (/Missing APPOINTMENT_SPREADSHEET_ID/i.test(message)) {
    return 'Missing APPOINTMENT_SPREADSHEET_ID Script Property.';
  }
  if (/Cannot open spreadsheet/i.test(message)) return message;
  if (/lock/i.test(message)) return 'Could not acquire the appointment sheet lock; retry shortly.';
  return message ? `${fallback} ${message.slice(0, 240)}` : fallback;
}

function requiredText_(value, maxLength, fieldName) {
  const text = boundedText_(value, maxLength);
  if (!text) throw new Error('Missing required field: ' + fieldName);
  return text;
}

function boundedText_(value, maxLength) {
  return String(value == null ? '' : value).trim().slice(0, maxLength);
}

function guardSheetText_(value) {
  const text = String(value == null ? '' : value);
  return /^[\u0000-\u0020]*[=+\-@]/.test(text) ? "'" + text : text;
}

function unguardSheetText_(value) {
  return String(value || '').replace(/^'(?=[\u0000-\u0020]*[=+\-@])/, '');
}

function constantTimeEquals_(actual, expected) {
  let mismatch = actual.length ^ expected.length;
  const length = Math.max(actual.length, expected.length);
  for (let i = 0; i < length; i++) {
    mismatch |= (actual.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  }
  return mismatch === 0;
}

function jsonOutput_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function jsonpOutput_(callback, value) {
  return ContentService.createTextOutput(callback + '(' + JSON.stringify(value) + ');')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}
