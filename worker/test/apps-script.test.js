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

function makeBackend() {
  const sheets = new Map([
    ["Students", new MockSheet([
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
        getProperty: (name) => ({
          API_SHARED_SECRET: "test-secret",
          GOOGLE_CLIENT_ID: "test-client"
        })[name] || ""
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
    Utilities: { getUuid: () => `test-id-${++uuid}` },
    UrlFetchApp: {
      fetch: (url) => {
        const token = new URL(url).searchParams.get("id_token");
        const user = token === "viewer-token"
          ? { email: "viewer@example.com", role: "viewer" }
          : token === "admin-token"
            ? { email: "admin@example.com", role: "admin" }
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

  return { call, sheets, getSettings: context.getFeeSettings };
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
