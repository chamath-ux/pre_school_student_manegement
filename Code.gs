const STUDENTS_SHEET = "Students";
const USERS_SHEET = "Users";
const STUDENT_HEADERS = ["id", "name", "className", "status", "updatedAt"];
const USER_HEADERS = ["email", "role", "active"];

function doPost(event) {
  try {
    const request = JSON.parse(event.postData.contents || "{}");
    const configuredSecret = PropertiesService.getScriptProperties().getProperty("API_SHARED_SECRET");
    if (!configuredSecret || request.secret !== configuredSecret) {
      return jsonResponse({ ok: false, error: "Access denied." });
    }

    const user = authenticate(request.idToken);
    const payload = request.payload || {};
    let result;
    if (request.action === "listStudents") {
      result = listStudents(user);
    } else if (request.action === "saveStudent") {
      requireRole(user, ["admin", "staff"]);
      result = { student: saveStudent(payload) };
    } else if (request.action === "deleteStudent") {
      requireRole(user, ["admin"]);
      result = deleteStudent(payload);
    } else {
      throw new Error("Unsupported action.");
    }
    return jsonResponse(Object.assign({ ok: true }, result));
  } catch (error) {
    return jsonResponse({ ok: false, error: error.message || "The request could not be completed." });
  }
}

function setupSheets() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  ensureSheet(spreadsheet, STUDENTS_SHEET, STUDENT_HEADERS);
  ensureSheet(spreadsheet, USERS_SHEET, USER_HEADERS);
}

function ensureSheet(spreadsheet, name, headers) {
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
}

function authenticate(idToken) {
  if (!idToken || typeof idToken !== "string" || idToken.length > 5000) {
    throw new Error("A valid Google sign-in is required.");
  }
  const tokenUrl = "https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken);
  const tokenResponse = UrlFetchApp.fetch(tokenUrl, { muteHttpExceptions: true });
  if (tokenResponse.getResponseCode() !== 200) {
    throw new Error("Google sign-in expired or is invalid. Please sign in again.");
  }

  const token = JSON.parse(tokenResponse.getContentText());
  const clientId = PropertiesService.getScriptProperties().getProperty("GOOGLE_CLIENT_ID");
  if (!clientId || token.aud !== clientId || token.email_verified !== "true") {
    throw new Error("Google sign-in could not be verified.");
  }

  const email = String(token.email || "").toLowerCase();
  const userSheet = getSheet(USERS_SHEET);
  const users = userSheet.getDataRange().getValues();
  const account = users.slice(1).find((row) =>
    String(row[0] || "").trim().toLowerCase() === email &&
    String(row[2]).trim().toLowerCase() === "true"
  );
  if (!account) {
    throw new Error("This Google account is not approved for access.");
  }

  const role = String(account[1] || "").trim().toLowerCase();
  if (["admin", "staff", "viewer"].indexOf(role) === -1) {
    throw new Error("The account has an invalid access role.");
  }
  return { email: email, role: role };
}

function listStudents(user) {
  const sheet = getSheet(STUDENTS_SHEET);
  const values = sheet.getDataRange().getValues();
  const students = values.slice(1)
    .filter((row) => row[0])
    .map((row) => ({
      id: String(row[0]),
      name: String(row[1] || ""),
      className: String(row[2] || ""),
      status: String(row[3] || "Active")
    }));
  return { profile: user, students: students };
}

function saveStudent(payload) {
  const name = requiredText(payload.name, "Student name", 100);
  const className = requiredText(payload.className, "Class", 80);
  const status = String(payload.status || "Active");
  const requestedId = String(payload.id || "").trim();
  if (requestedId.length > 100) {
    throw new Error("Student record ID is invalid.");
  }
  if (["Active", "Inactive"].indexOf(status) === -1) {
    throw new Error("Choose a valid student status.");
  }

  const sheet = getSheet(STUDENTS_SHEET);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const values = sheet.getDataRange().getValues();
    const id = requestedId || Utilities.getUuid();
    const rowIndex = values.findIndex((row, index) => index > 0 && String(row[0]) === id);
    const row = [id, name, className, status, new Date().toISOString()];
    if (rowIndex === -1) {
      sheet.appendRow(row);
    } else {
      sheet.getRange(rowIndex + 1, 1, 1, row.length).setValues([row]);
    }
    return { id: id, name: name, className: className, status: status };
  } finally {
    lock.releaseLock();
  }
}

function deleteStudent(payload) {
  const id = String(payload.id || "").trim();
  if (!id || id.length > 100) {
    throw new Error("A valid student record is required.");
  }
  const sheet = getSheet(STUDENTS_SHEET);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const values = sheet.getDataRange().getValues();
    const rowIndex = values.findIndex((row, index) => index > 0 && String(row[0]) === id);
    if (rowIndex === -1) {
      throw new Error("Student record was not found.");
    }
    sheet.deleteRow(rowIndex + 1);
    return { deleted: true };
  } finally {
    lock.releaseLock();
  }
}

function requireRole(user, roles) {
  if (roles.indexOf(user.role) === -1) {
    throw new Error("Your account does not have permission to do that.");
  }
}

function requiredText(value, label, maxLength) {
  const text = String(value || "").trim();
  if (!text || text.length > maxLength) {
    throw new Error(label + " is required and must be " + maxLength + " characters or fewer.");
  }
  if (/^[=+\-@]/.test(text)) {
    throw new Error(label + " cannot start with a spreadsheet formula character.");
  }
  return text;
}

function getSheet(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) {
    throw new Error("Setup is incomplete. Run setupSheets() in Apps Script.");
  }
  return sheet;
}

function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
