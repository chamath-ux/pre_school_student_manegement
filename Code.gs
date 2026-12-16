const STUDENTS_SHEET = "Students";
const USERS_SHEET = "Users";
const FEE_PLANS_SHEET = "FeePlans";
const PAYMENTS_SHEET = "Payments";
const STUDENT_HEADERS = ["id", "name", "className", "status", "updatedAt"];
const USER_HEADERS = ["email", "role", "active"];
const FEE_PLAN_HEADERS = ["id", "name", "amount", "billingPeriod", "description", "status", "updatedAt"];
const PAYMENT_HEADERS = ["id", "studentId", "studentName", "feePlanId", "feePlanName", "feePlanAmount", "billingPeriod", "amount", "paidAt", "method", "reference", "recordedBy", "createdAt"];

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
    } else if (request.action === "listFeeData") {
      requireRole(user, ["admin", "staff"]);
      result = listFeeData();
    } else if (request.action === "saveStudent") {
      requireRole(user, ["admin", "staff"]);
      result = { student: saveStudent(payload) };
    } else if (request.action === "deleteStudent") {
      requireRole(user, ["admin"]);
      result = deleteStudent(payload);
    } else if (request.action === "saveFeePlan") {
      requireRole(user, ["admin", "staff"]);
      result = { feePlan: saveFeePlan(payload) };
    } else if (request.action === "recordPayment") {
      requireRole(user, ["admin", "staff"]);
      result = { payment: recordPayment(payload, user) };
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
  ensureSheet(spreadsheet, FEE_PLANS_SHEET, FEE_PLAN_HEADERS);
  ensureSheet(spreadsheet, PAYMENTS_SHEET, PAYMENT_HEADERS);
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

function listFeeData() {
  const plans = getSheet(FEE_PLANS_SHEET).getDataRange().getValues();
  const paymentRows = getSheet(PAYMENTS_SHEET).getDataRange().getValues();
  const students = getSheet(STUDENTS_SHEET).getDataRange().getValues();
  return {
    feePlans: plans.slice(1).filter((row) => row[0]).map((row) => ({
      id: String(row[0]),
      name: String(row[1] || ""),
      amount: Number(row[2]) || 0,
      billingPeriod: String(row[3] || ""),
      description: String(row[4] || ""),
      status: String(row[5] || "Active")
    })),
    payments: paymentRows.slice(1).filter((row) => row[0]).map((row) => ({
      id: String(row[0]),
      studentId: String(row[1] || ""),
      studentName: String(row[2] || ""),
      feePlanId: String(row[3] || ""),
      feePlanName: String(row[4] || ""),
      feePlanAmount: Number(row[5]) || 0,
      billingPeriod: String(row[6] || ""),
      amount: Number(row[7]) || 0,
      paidAt: formatDate(row[8]),
      method: String(row[9] || ""),
      reference: String(row[10] || ""),
      recordedBy: String(row[11] || "")
    })),
    students: students.slice(1).filter((row) => row[0]).map((row) => ({
      id: String(row[0]),
      name: String(row[1] || ""),
      className: String(row[2] || ""),
      status: String(row[3] || "Active")
    }))
  };
}

function saveFeePlan(payload) {
  const name = requiredText(payload.name, "Fee plan name", 100);
  const amount = requiredAmount(payload.amount);
  const billingPeriod = String(payload.billingPeriod || "");
  const description = optionalText(payload.description, 300, "Description");
  const status = String(payload.status || "Active");
  const requestedId = String(payload.id || "").trim();
  if (requestedId.length > 100) {
    throw new Error("Fee plan ID is invalid.");
  }
  if (["One-time", "Monthly", "Termly", "Annual"].indexOf(billingPeriod) === -1) {
    throw new Error("Choose a valid billing period.");
  }
  if (["Active", "Inactive"].indexOf(status) === -1) {
    throw new Error("Choose a valid fee plan status.");
  }

  const sheet = getSheet(FEE_PLANS_SHEET);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const values = sheet.getDataRange().getValues();
    const id = requestedId || Utilities.getUuid();
    const rowIndex = values.findIndex((row, index) => index > 0 && String(row[0]) === id);
    const row = [id, name, amount, billingPeriod, description, status, new Date().toISOString()];
    if (rowIndex === -1) {
      if (requestedId) {
        throw new Error("Fee plan was not found.");
      }
      sheet.appendRow(row);
    } else {
      sheet.getRange(rowIndex + 1, 1, 1, row.length).setValues([row]);
    }
    return { id: id, name: name, amount: amount, billingPeriod: billingPeriod, description: description, status: status };
  } finally {
    lock.releaseLock();
  }
}

function recordPayment(payload, user) {
  const studentId = requiredId(payload.studentId, "Student");
  const feePlanId = requiredId(payload.feePlanId, "Fee plan");
  const amount = requiredAmount(payload.amount);
  const paidAt = validDate(payload.paidAt);
  const method = String(payload.method || "");
  const reference = optionalText(payload.reference, 100, "Reference");
  if (["Cash", "Bank transfer", "Card", "Online", "Other"].indexOf(method) === -1) {
    throw new Error("Choose a valid payment method.");
  }

  const students = getSheet(STUDENTS_SHEET).getDataRange().getValues();
  const student = students.slice(1).find((row) => String(row[0]) === studentId);
  if (!student) {
    throw new Error("Student record was not found.");
  }
  const plans = getSheet(FEE_PLANS_SHEET).getDataRange().getValues();
  const plan = plans.slice(1).find((row) => String(row[0]) === feePlanId);
  if (!plan) {
    throw new Error("Fee plan was not found.");
  }

  const sheet = getSheet(PAYMENTS_SHEET);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const id = Utilities.getUuid();
    const createdAt = new Date().toISOString();
    const studentName = String(student[1] || "");
    const feePlanName = String(plan[1] || "");
    const feePlanAmount = Number(plan[2]) || 0;
    const billingPeriod = String(plan[3] || "");
    sheet.appendRow([
      id, studentId, studentName, feePlanId, feePlanName, feePlanAmount,
      billingPeriod, amount, paidAt, method, reference, user.email, createdAt
    ]);
    return {
      id: id,
      studentId: studentId,
      studentName: studentName,
      feePlanId: feePlanId,
      feePlanName: feePlanName,
      feePlanAmount: feePlanAmount,
      billingPeriod: billingPeriod,
      amount: amount,
      paidAt: paidAt,
      method: method,
      reference: reference,
      recordedBy: user.email
    };
  } finally {
    lock.releaseLock();
  }
}

function requiredId(value, label) {
  const id = String(value || "").trim();
  if (!id || id.length > 100) {
    throw new Error("A valid " + label.toLowerCase() + " is required.");
  }
  return id;
}

function requiredAmount(value) {
  const amount = Number(value);
  if (!isFinite(amount) || amount <= 0 || amount > 1000000000000 ||
      Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001) {
    throw new Error("Enter an amount greater than zero with no more than two decimal places.");
  }
  return Math.round(amount * 100) / 100;
}

function optionalText(value, maxLength, label) {
  const text = String(value || "").trim();
  if (text.length > maxLength || /^[=+\-@]/.test(text)) {
    throw new Error(label + " is too long or contains an invalid value.");
  }
  return text;
}

function validDate(value) {
  const date = String(value || "");
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(date + "T00:00:00Z") : null;
  if (!parsed || !isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error("Enter a valid payment date.");
  }
  return date;
}

function formatDate(value) {
  if (value instanceof Date) {
    return Utilities.formatDate(value, Session.getScriptTimeZone(), "yyyy-MM-dd");
  }
  return String(value || "");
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
    const recordedPayments = getSheet(PAYMENTS_SHEET).getDataRange().getValues();
    if (recordedPayments.slice(1).some((row) => String(row[1]) === id)) {
      throw new Error("This student has payment history. Mark the student inactive instead of deleting the record.");
    }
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
