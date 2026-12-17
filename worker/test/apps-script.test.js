import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const source = fs.readFileSync(path.join(projectRoot, "Code.gs"), "utf8");

class MockSheet {
  constructor(rows) {
    this.rows = rows.map((row) => row.slice());
  }

  getLastRow() {
    return this.rows.length;
  }

  getDataRange() {
    return { getValues: () => this.rows.map((row) => row.slice()) };
  }

  getRange(row, column, rowCount, columnCount) {
    return {
      setValues: (values) => {
        for (let rowOffset = 0; rowOffset < rowCount; rowOffset += 1) {
          const currentRow = this.rows[row - 1 + rowOffset] || [];
          for (let columnOffset = 0; columnOffset < columnCount; columnOffset += 1) {
            currentRow[column - 1 + columnOffset] = values[rowOffset][columnOffset];
          }
          this.rows[row - 1 + rowOffset] = currentRow;
        }
      }
    };
  }

  setFrozenRows() {}

  appendRow(row) {
    this.rows.push(row.slice());
  }

  deleteRow(row) {
    this.rows.splice(row - 1, 1);
  }
}

function makeBackend(studentRows) {
  const scriptProperties = new Map([
    ["API_SHARED_SECRET", "test-secret"],
    ["GOOGLE_CLIENT_ID", "test-client"]
  ]);
  const triggers = [];
  const sheets = new Map([
    ["Students", new MockSheet(studentRows || [
      ["id", "name", "className", "status", "updatedAt"],
      ["student-1", "Nora Lee", "Class A", "Active", ""]
    ])],
    ["Users", new MockSheet([
      ["email", "role", "active"],
      ["admin@example.com", "admin", true],
      ["staff@example.com", "staff", true],
      ["viewer@example.com", "viewer", true]
    ])]
  ]);
  let uuid = 0;
  const context = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (name) => scriptProperties.get(name) || "",
        setProperty: (name, value) => scriptProperties.set(name, String(value))
      })
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      newTrigger: (handler) => ({
        timeBased() { return this; },
        everyDays() { return this; },
        atHour() { return this; },
        create() {
          const trigger = { getHandlerFunction: () => handler };
          triggers.push(trigger);
          return trigger;
        }
      })
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: (name) => sheets.get(name) || null,
        insertSheet: (name) => {
          const sheet = new MockSheet([]);
          sheets.set(name, sheet);
          return sheet;
        }
      })
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      getUuid: () => `test-id-${++uuid}`,
      formatDate: (value) => new Date(value).toISOString().slice(0, 10)
    },
    UrlFetchApp: {
      fetch: (url) => {
        const token = new URL(url).searchParams.get("id_token");
        const user = token === "viewer-token"
          ? { email: "viewer@example.com", role: "viewer" }
          : token === "admin-token"
            ? { email: "admin@example.com", role: "admin" }
            : token === "guardian-token"
              ? { email: "parent@example.com" }
            : { email: "staff@example.com", role: "staff" };
        return {
          getResponseCode: () => token ? 200 : 400,
          getContentText: () => JSON.stringify({
            email: user.email,
            aud: "test-client",
            email_verified: "true"
          })
        };
      }
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (text) => ({
        text,
        setMimeType() { return this; }
      })
    },
    Session: { getScriptTimeZone: () => "UTC" },
    Date,
    isFinite,
    console
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  context.setupSheets();

  function call(action, payload, token = "staff-token") {
    const output = context.doPost({
      postData: {
        contents: JSON.stringify({
          secret: "test-secret",
          idToken: token,
          action,
          payload: payload || {}
        })
      }
    });
    return JSON.parse(output.text);
  }

  return {
    call,
    sheets,
    triggers,
    setup: context.setupSheets,
    runScheduled: context.runScheduledInvoiceGeneration,
    getSettings: context.getFeeSettings
  };
}

test("staff can create fee plans and record linked partial payments", () => {
  const backend = makeBackend();
  const planResult = backend.call("saveFeePlan", {
    name: "Monthly tuition",
    amount: 125.5,
    billingPeriod: "Monthly",
    description: "Core tuition",
    status: "Active"
  });
  assert.equal(planResult.ok, true);

  const paymentResult = backend.call("recordPayment", {
    studentId: "student-1",
    feePlanId: planResult.feePlan.id,
    amount: 50,
    paidAt: "2026-12-16",
    method: "Cash",
    reference: "receipt-42"
  });
  assert.equal(paymentResult.ok, true);
  assert.equal(paymentResult.payment.amount, 50);

  const listResult = backend.call("listFeeData");
  assert.equal(listResult.feePlans.length, 1);
  assert.equal(listResult.payments.length, 1);
  assert.equal(listResult.payments[0].studentId, "student-1");
  assert.equal(listResult.payments[0].studentName, "Nora Lee");
  assert.equal(listResult.payments[0].feePlanName, "Monthly tuition");
  assert.equal(listResult.payments[0].reference, "receipt-42");

  const deletion = backend.call("deleteStudent", { id: "student-1" }, "admin-token");
  assert.equal(deletion.ok, false);
  assert.match(deletion.error, /payment history/i);
});

test("fee endpoints reject viewers and invalid payment values", () => {
  const backend = makeBackend();
  backend.call("saveFeePlan", {
    name: "Monthly tuition",
    amount: 125,
    billingPeriod: "Monthly",
    status: "Active"
  });
  const planId = backend.sheets.get("FeePlans").rows[1][0];

  const denied = backend.call("listFeeData", {}, "viewer-token");
  assert.equal(denied.ok, false);
  assert.match(denied.error, /permission/i);

  const invalidDate = backend.call("recordPayment", {
    studentId: "student-1",
    feePlanId: planId,
    amount: 10,
    paidAt: "2026-02-31",
    method: "Cash"
  });
  assert.equal(invalidDate.ok, false);
  assert.match(invalidDate.error, /payment date/i);
  assert.equal(backend.sheets.get("Payments").rows.length, 1);
});

test("daily billing creates boundary invoices once and respects assignment end dates", () => {
  const backend = makeBackend();
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const monthStart = today.slice(0, 7) + "-01";
  const monthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const nextDay = new Date(Date.UTC(year, month - 1, 2)).toISOString().slice(0, 10);
  const previousMonthEnd = new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
  const yearStart = today.slice(0, 4) + "-01-01";
  const previousYearEnd = new Date(Date.UTC(year, 0, 0)).toISOString().slice(0, 10);
  const yearEnd = today.slice(0, 4) + "-12-31";
  const expectedDueDate = new Date(today + "T00:00:00Z");
  expectedDueDate.setUTCDate(expectedDueDate.getUTCDate() + 7);
  const expectedDueDateString = expectedDueDate.toISOString().slice(0, 10);

  backend.sheets.get("FeePlans").appendRow([
    "monthly-plan", "Monthly tuition", 100, "Monthly", "", "Active", ""
  ]);
  backend.sheets.get("FeePlans").appendRow([
    "termly-plan", "Term tuition", 250, "Termly", "", "Active", ""
  ]);
  backend.sheets.get("FeePlans").appendRow([
    "annual-plan", "Annual tuition", 900, "Annual", "", "Active", ""
  ]);
  backend.sheets.get("FeePlans").appendRow([
    "one-time-plan", "Registration", 50, "One-time", "", "Active", ""
  ]);
  backend.sheets.get("StudentPlans").appendRow([
    "monthly-assignment", "student-1", "monthly-plan", previousMonthEnd, today.slice(0, 7) + "-15",
    "Inactive", "", ""
  ]);
  backend.sheets.get("StudentPlans").appendRow([
    "mid-month-assignment", "student-1", "monthly-plan", nextDay, monthEnd,
    "Active", "", ""
  ]);
  backend.sheets.get("StudentPlans").appendRow([
    "boundary-assignment", "student-1", "monthly-plan", monthStart, monthEnd,
    "Active", "", ""
  ]);
  backend.sheets.get("StudentPlans").appendRow([
    "ended-assignment", "student-1", "monthly-plan", previousMonthEnd, previousMonthEnd,
    "Inactive", "", ""
  ]);
  backend.sheets.get("StudentPlans").appendRow([
    "termly-assignment", "student-1", "termly-plan", previousMonthEnd, monthEnd,
    "Active", "", ""
  ]);
  backend.sheets.get("StudentPlans").appendRow([
    "annual-assignment", "student-1", "annual-plan", previousYearEnd, yearEnd,
    "Active", "", ""
  ]);
  backend.sheets.get("StudentPlans").appendRow([
    "one-time-assignment", "student-1", "one-time-plan", today, today,
    "Active", "", ""
  ]);
  backend.sheets.get("SchoolTerms").appendRow(["Current term", monthStart, monthEnd]);

  assert.equal(backend.triggers.length, 1);
  backend.setup();
  assert.equal(backend.triggers.length, 1);

  const firstRun = backend.runScheduled();
  assert.equal(firstRun.invoicesCreated, 4);
  assert.equal(firstRun.linesAdded, 4);
  const invoices = backend.sheets.get("Invoices").rows.slice(1);
  const invoiceLines = backend.sheets.get("InvoiceLines").rows.slice(1);
  assert.equal(invoices.length, 4);
  assert.ok(invoices.every((invoice) => invoice[8] === expectedDueDateString));
  assert.deepEqual(invoices.map((invoice) => invoice[4]).sort(), [
    "Annual", "Monthly", "One-time", "Termly"
  ]);
  const monthlyInvoice = invoices.find((invoice) => invoice[4] === "Monthly");
  assert.equal(monthlyInvoice[5], monthStart);
  assert.equal(monthlyInvoice[6], monthEnd);
  const billedAssignmentIds = invoiceLines.map((line) => line[2]);
  assert.ok(billedAssignmentIds.includes("monthly-assignment"));
  assert.ok(!billedAssignmentIds.includes("mid-month-assignment"));
  assert.ok(!billedAssignmentIds.includes("boundary-assignment"));
  assert.ok(!billedAssignmentIds.includes("ended-assignment"));

  const secondRun = backend.runScheduled();
  assert.equal(secondRun.invoicesCreated, 0);
  assert.equal(secondRun.linesAdded, 0);
  assert.equal(backend.sheets.get("Invoices").rows.length, 5);
  assert.equal(backend.sheets.get("InvoiceLines").rows.length, 5);
});

test("guardian details are added to existing student sheets and returned", () => {
  const backend = makeBackend();
  const studentsSheet = backend.sheets.get("Students");
  assert.deepEqual(studentsSheet.rows[0].slice(5), [
    "guardianName", "guardianRelationship", "guardianPhone", "guardianEmail"
  ]);
  const existingStudent = backend.call("listStudents").students[0];
  assert.equal(existingStudent.guardianName, "");
  assert.equal(existingStudent.guardianEmail, "");

  const invalidEmail = backend.call("saveStudent", {
    id: "student-1",
    name: "Nora Lee",
    className: "Class A",
    guardianEmail: "not-an-email"
  });
  assert.equal(invalidEmail.ok, false);
  assert.match(invalidEmail.error, /guardian email/i);

  const saved = backend.call("saveStudent", {
    id: "student-1",
    name: "Nora Lee",
    className: "Class A",
    status: "Active",
    guardianName: "Mina Lee",
    guardianRelationship: "Mother",
    guardianPhone: "+1 (555) 010-1234",
    guardianEmail: "mina@example.com"
  });
  assert.equal(saved.ok, true);

  const student = backend.call("listStudents").students[0];
  assert.equal(student.guardianName, "Mina Lee");
  assert.equal(student.guardianRelationship, "Mother");
  assert.equal(student.guardianPhone, "+1 (555) 010-1234");
  assert.equal(student.guardianEmail, "mina@example.com");
});

test("setup repairs blank student header columns before guardian fields", () => {
  const backend = makeBackend([
    ["id", "name", "className", "status", "updatedAt", "", "", "guardianName",
      "guardianRelationship", "guardianPhone", "guardianEmail"],
    ["student-1", "Nora Lee", "Class A", "Active", "", "Mina Lee", "Mother",
      "+1 (555) 010-1234", "mina@example.com", "", ""]
  ]);
  const studentsSheet = backend.sheets.get("Students");
  assert.deepEqual(studentsSheet.rows[0].slice(0, 9), [
    "id", "name", "className", "status", "updatedAt",
    "guardianName", "guardianRelationship", "guardianPhone", "guardianEmail"
  ]);
  assert.deepEqual(studentsSheet.rows[0].slice(9), ["", ""]);

  const student = backend.call("listStudents").students[0];
  assert.equal(student.guardianName, "Mina Lee");
  assert.equal(student.guardianRelationship, "Mother");
  assert.equal(student.guardianPhone, "+1 (555) 010-1234");
  assert.equal(student.guardianEmail, "mina@example.com");

  const saved = backend.call("saveStudent", {
    id: "student-1",
    name: "Nora Lee",
    className: "Class A",
    guardianName: "Mina Lee",
    guardianRelationship: "Mother",
    guardianPhone: "+1 (555) 010-1234",
    guardianEmail: "mina@example.com"
  });
  assert.equal(saved.ok, true);
  assert.deepEqual(studentsSheet.rows[1].slice(5, 9), [
    "Mina Lee", "Mother", "+1 (555) 010-1234", "mina@example.com"
  ]);
});

test("guardian portal is limited to matching students and supports immediate plan selection", () => {
  const backend = makeBackend();
  const students = backend.sheets.get("Students");
  students.rows[1][8] = "parent@example.com";
  students.appendRow([
    "student-2", "Eli Lee", "Class B", "Active", "",
    "", "", "", "other@example.com"
  ]);
  backend.sheets.get("FeePlans").appendRow([
    "plan-active", "Monthly tuition", 120, "Monthly", "Tuition", "Active", ""
  ]);
  backend.sheets.get("FeePlans").appendRow([
    "plan-inactive", "Old plan", 80, "Monthly", "", "Inactive", ""
  ]);
  backend.sheets.get("Invoices").appendRow([
    "invoice-1", "INV-2026-000001", "student-1", "Nora Lee", "Monthly",
    "2026-12-01", "2026-12-31", "2026-12-01", "2026-12-31", "staff@example.com", ""
  ]);
  backend.sheets.get("InvoiceLines").appendRow([
    "line-1", "invoice-1", "assignment-1", "plan-active", "Monthly tuition",
    "Fee", 120, "staff@example.com", ""
  ]);
  backend.sheets.get("FeeTransactions").appendRow([
    "transaction-1", "invoice-1", "Payment", 40, "2026-12-16", "Cash",
    "", "", "", "staff@example.com", ""
  ]);

  const data = backend.call("getStudentPortalData", {}, "guardian-token");
  assert.equal(data.ok, true);
  assert.equal(data.profile.email, "parent@example.com");
  assert.equal(data.students.length, 1);
  assert.equal(data.students[0].name, "Nora Lee");
  assert.deepEqual(data.feePlans.map((plan) => plan.id), ["plan-active"]);
  assert.equal(data.students[0].invoices[0].balance, 80);
  const mainAppAccess = backend.call("listStudents", {}, "guardian-token");
  assert.equal(mainAppAccess.ok, false);
  assert.match(mainAppAccess.error, /not approved/i);

  const subscription = backend.call("subscribeStudentToPlan", {
    studentId: "student-1",
    feePlanId: "plan-active"
  }, "guardian-token");
  assert.equal(subscription.ok, true);
  assert.equal(subscription.assignment.status, "Active");

  const overlappingSubscription = backend.call("subscribeStudentToPlan", {
    studentId: "student-1",
    feePlanId: "plan-active"
  }, "guardian-token");
  assert.equal(overlappingSubscription.ok, false);
  assert.match(overlappingSubscription.error, /overlapping active fee plan assignment/i);

  const refreshed = backend.call("getStudentPortalData", {}, "guardian-token");
  assert.equal(refreshed.students[0].assignments.length, 1);

  const otherStudent = backend.call("subscribeStudentToPlan", {
    studentId: "student-2",
    feePlanId: "plan-active"
  }, "guardian-token");
  assert.equal(otherStudent.ok, false);
  assert.match(otherStudent.error, /access to this student/i);
  const inactivePlan = backend.call("subscribeStudentToPlan", {
    studentId: "student-1",
    feePlanId: "plan-inactive"
  }, "guardian-token");
  assert.equal(inactivePlan.ok, false);
  assert.match(inactivePlan.error, /active fee plan/i);
  assert.equal(backend.sheets.get("StudentPlans").rows.length, 2);
});

test("staff announcements are visible to families until expired or archived", () => {
  const backend = makeBackend();
  backend.sheets.get("Students").rows[1][8] = "parent@example.com";
  backend.sheets.get("Announcements").appendRow([
    "expired-announcement", "Old notice", "This notice has expired.",
    "2020-01-01T00:00:00.000Z", "staff@example.com", "2020-12-31", "Published",
    "2020-01-01T00:00:00.000Z"
  ]);
  const published = backend.call("saveAnnouncement", {
    title: "School closed Friday",
    message: "The school will be closed this Friday.",
    expiresAt: "2099-12-31"
  });

  assert.equal(published.ok, true);
  assert.equal(published.announcement.status, "Published");
  assert.equal(published.announcement.publishedBy, "staff@example.com");

  const denied = backend.call("saveAnnouncement", {
    title: "Unauthorized notice",
    message: "This should not be published."
  }, "viewer-token");
  assert.equal(denied.ok, false);
  assert.match(denied.error, /permission/i);

  const invalidExpiry = backend.call("saveAnnouncement", {
    title: "Invalid expiry",
    message: "This should not be published.",
    expiresAt: "2020-01-01"
  });
  assert.equal(invalidExpiry.ok, false);
  assert.match(invalidExpiry.error, /past/i);

  const portal = backend.call("getStudentPortalData", {}, "guardian-token");
  assert.equal(portal.ok, true);
  assert.deepEqual(portal.announcements.map((announcement) => announcement.id), [
    published.announcement.id
  ]);
  assert.equal(portal.announcements[0].title, "School closed Friday");

  const archived = backend.call("archiveAnnouncement", {
    id: published.announcement.id
  });
  assert.equal(archived.ok, true);
  assert.equal(archived.announcement.status, "Archived");
  assert.equal(backend.call("getStudentPortalData", {}, "guardian-token").announcements.length, 0);
  assert.equal(backend.call("listFeeData").announcements[0].status, "Archived");
});

test("admins can save school details for receipt and invoice previews", () => {
  const backend = makeBackend();
  const saved = backend.call("saveFeeSettings", {
    schoolName: "Maple Grove School",
    schoolAddress: "12 Garden Road\nColombo",
    lateFeeType: "fixed",
    lateFeeValue: 0,
    lateFeeGraceDays: 0,
    lateFeeCap: 0
  }, "admin-token");

  assert.equal(saved.ok, true);
  const savedSettings = backend.getSettings();
  assert.equal(savedSettings.schoolName, "Maple Grove School");
  assert.equal(savedSettings.schoolAddress, "12 Garden Road\nColombo");

  backend.call("saveFeeSettings", {
    lateFeeType: "fixed",
    lateFeeValue: 5,
    lateFeeGraceDays: 0,
    lateFeeCap: 0
  }, "admin-token");
  assert.equal(backend.getSettings().schoolName, "Maple Grove School");
  assert.equal(backend.getSettings().schoolAddress, "12 Garden Road\nColombo");
});

test("school identity can be configured directly in the FeeSettings sheet", () => {
  const backend = makeBackend();
  const settingsRows = backend.sheets.get("FeeSettings").rows;
  const schoolName = settingsRows.find((row) => row[0] === "schoolName");
  const schoolAddress = settingsRows.find((row) => row[0] === "schoolAddress");

  assert.ok(schoolName);
  assert.ok(schoolAddress);
  schoolName[1] = "Maple Grove School";
  schoolAddress[1] = "12 Garden Road\nColombo";

  assert.equal(backend.getSettings().schoolName, "Maple Grove School");
  assert.equal(backend.getSettings().schoolAddress, "12 Garden Road\nColombo");
});
