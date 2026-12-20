(() => {
  const config = window.APP_CONFIG || {};
  const loginPanel = document.getElementById("login-panel");
  const dashboard = document.getElementById("dashboard");
  const loginMessage = document.getElementById("login-message");
  const dashboardMessage = document.getElementById("dashboard-message");
  const searchInput = document.getElementById("student-search");
  const studentRows = document.getElementById("student-rows");
  const studentDialog = document.getElementById("student-dialog");
  const studentForm = document.getElementById("student-form");
  const feeData = {
    announcements: [],
    feePlans: [],
    assignments: [],
    invoices: [],
    invoiceLines: [],
    transactions: [],
    legacyPayments: [],
    students: [],
    settings: {
      schoolName: "",
      schoolAddress: "",
      lateFeeType: "fixed",
      lateFeeValue: 0,
      lateFeeGraceDays: 0,
      lateFeeCap: 0
    }
  };
  let credential = "";
  let profile = null;
  let students = [];
  let selectedInvoiceId = "";
  let currentReceipt = null;

  document.getElementById("school-name").textContent = config.schoolName || "Student Management";
  document.getElementById("fee-currency-label").textContent = config.currency ? `(${config.currency})` : "";
  document.getElementById("payment-currency-label").textContent = config.currency ? `(${config.currency})` : "";
  document.getElementById("refund-currency-label").textContent = config.currency ? `(${config.currency})` : "";
  document.getElementById("late-fee-currency-label").textContent = config.currency ? `(${config.currency})` : "";

  function showMessage(element, text, isError) {
    element.textContent = text || "";
    element.classList.toggle("is-error", Boolean(isError && text));
    element.classList.toggle("is-success", Boolean(!isError && text));
  }

  function setSignedIn(isSignedIn) {
    loginPanel.hidden = isSignedIn;
    dashboard.hidden = !isSignedIn;
    document.getElementById("sign-out").hidden = !isSignedIn;
  }

  function setActiveSection(section) {
    ["students", "fee-plans", "assignments", "invoices", "payments", "reports", "announcements"].forEach((name) => {
      const selected = name === section;
      const tab = document.getElementById(`tab-${name}`);
      const panel = document.getElementById(`panel-${name}`);
      tab.classList.toggle("is-selected", selected);
      tab.setAttribute("aria-selected", String(selected));
      panel.hidden = !selected;
    });
    if (section === "reports") {
      renderReports();
    }
  }

  function formatAmount(amount) {
    const currency = config.currency;
    if (currency) {
      try {
        return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(amount) || 0);
      } catch {
        return `${(Number(amount) || 0).toFixed(2)} ${currency}`;
      }
    }
    return (Number(amount) || 0).toFixed(2);
  }

  function localDate(date) {
    const value = date || new Date();
    const local = new Date(value.getTime() - value.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }

  function shiftDate(date, days) {
    const shifted = new Date(`${date}T00:00:00Z`);
    shifted.setUTCDate(shifted.getUTCDate() + days);
    return shifted.toISOString().slice(0, 10);
  }

  function setCurrentMonthRange() {
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth(), 1);
    const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    document.getElementById("report-from").value = localDate(first);
    document.getElementById("report-to").value = localDate(last);
  }

  function appendTextCell(row, value, className) {
    const cell = document.createElement("td");
    if (className) {
      cell.className = className;
    }
    cell.textContent = value == null ? "" : String(value);
    row.append(cell);
    return cell;
  }

  function api(action, payload) {
    return fetch(config.apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${credential}`
      },
      body: JSON.stringify({ action, payload: payload || {} })
    }).then(async (response) => {
      let result;
      try {
        result = await response.json();
      } catch {
        throw new Error("The server returned an unreadable response.");
      }
      if (!response.ok || !result.ok) {
        throw new Error(result.error || "The request could not be completed.");
      }
      return result;
    });
  }

  async function loadStudents() {
    showMessage(dashboardMessage, "Loading student records…", false);
    try {
      const result = await api("listStudents");
      profile = result.profile;
      students = result.students;
      document.getElementById("signed-in-as").textContent = `${profile.email} · ${profile.role}`;
      const canManageFees = profile.role === "admin" || profile.role === "staff";
      document.getElementById("add-student").hidden = !canManageFees;
      ["fee-plans", "assignments", "invoices", "payments", "reports", "announcements"].forEach((name) => {
        document.getElementById(`tab-${name}`).hidden = !canManageFees;
      });
      setSignedIn(true);
      setActiveSection("students");
      renderStudents();
      showMessage(dashboardMessage, "", false);
      if (canManageFees) {
        try {
          await loadFeeData();
        } catch (error) {
          showMessage(document.getElementById("invoice-message"), error.message, true);
          showMessage(document.getElementById("payment-message"), error.message, true);
        }
      }
    } catch (error) {
      credential = "";
      profile = null;
      setSignedIn(false);
      showMessage(loginMessage, error.message, true);
    }
  }

  async function loadFeeData() {
    const result = await api("listFeeData");
    Object.assign(feeData, result);
    renderFeePlans();
    renderAssignments();
    renderInvoices();
    renderTransactions();
    renderReports();
    renderAnnouncements();
  }

  function renderStudents() {
    const query = searchInput.value.trim().toLowerCase();
    const filtered = students.filter((student) => [
      student.name,
      student.className,
      student.status,
      student.guardianName,
      student.guardianRelationship,
      student.guardianPhone,
      student.guardianEmail
    ].filter(Boolean).join(" ").toLowerCase().includes(query));
    studentRows.replaceChildren();

    filtered.forEach((student) => {
      const row = document.createElement("tr");
      const nameCell = document.createElement("td");
      const name = document.createElement("span");
      name.className = "student-name";
      name.textContent = student.name;
      nameCell.append(name);
      const classCell = document.createElement("td");
      classCell.textContent = student.className;
      const guardianCell = document.createElement("td");
      guardianCell.className = "guardian-cell";
      if (student.guardianName) {
        const guardianName = document.createElement("span");
        guardianName.className = "guardian-name";
        guardianName.textContent = student.guardianName;
        guardianCell.append(guardianName);
        const guardianDetails = [
          student.guardianRelationship,
          student.guardianPhone,
          student.guardianEmail
        ].filter(Boolean).join(" · ");
        if (guardianDetails) {
          const details = document.createElement("span");
          details.className = "table-subtext";
          details.textContent = guardianDetails;
          guardianCell.append(details);
        }
      } else {
        guardianCell.classList.add("muted");
        guardianCell.textContent = "Not added";
      }
      const statusCell = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `status-badge ${student.status === "Active" ? "status-active" : "status-inactive"}`;
      badge.textContent = student.status;
      statusCell.append(badge);
      row.append(nameCell, classCell, guardianCell, statusCell);

      const actionsCell = document.createElement("td");
      actionsCell.className = "row-actions";
      if (profile.role === "admin" || profile.role === "staff") {
        const editButton = document.createElement("button");
        editButton.className = "text-button";
        editButton.type = "button";
        editButton.textContent = "Edit";
        editButton.addEventListener("click", () => openStudentDialog(student));
        actionsCell.append(editButton);
      }
      if (profile.role === "admin") {
        const deleteButton = document.createElement("button");
        deleteButton.className = "text-button text-danger";
        deleteButton.type = "button";
        deleteButton.textContent = "Delete";
        deleteButton.addEventListener("click", () => deleteStudent(student));
        actionsCell.append(deleteButton);
      }
      row.append(actionsCell);
      studentRows.append(row);
    });
    document.getElementById("student-count").textContent =
      `${filtered.length} ${filtered.length === 1 ? "student" : "students"}`;
    document.getElementById("empty-state").hidden = filtered.length !== 0;
  }

  function renderFeePlans() {
    const rows = document.getElementById("fee-plan-rows");
    rows.replaceChildren();
    feeData.feePlans.forEach((plan) => {
      const row = document.createElement("tr");
      const nameCell = appendTextCell(row, plan.name, "student-name");
      if (plan.description) {
        const description = document.createElement("span");
        description.className = "table-subtext";
        description.textContent = plan.description;
        nameCell.append(description);
      }
      appendTextCell(row, formatAmount(plan.amount));
      appendTextCell(row, plan.billingPeriod);
      appendStatusCell(row, plan.status);
      const actions = document.createElement("td");
      actions.className = "row-actions";
      const edit = makeActionButton("Edit", "text-button", () => openFeePlanDialog(plan));
      actions.append(edit);
      row.append(actions);
      rows.append(row);
    });
    document.getElementById("fee-plan-empty").hidden = feeData.feePlans.length > 0;
  }

  function renderAnnouncements() {
    const rows = document.getElementById("announcement-rows");
    rows.replaceChildren();
    feeData.announcements.forEach((announcement) => {
      const row = document.createElement("tr");
      appendTextCell(row, announcement.title, "student-name");
      appendTextCell(row, announcement.message, "announcement-message-cell");
      appendTextCell(row, announcement.publishedAt
        ? new Date(announcement.publishedAt).toLocaleString()
        : "—");
      appendTextCell(row, announcement.expiresAt || "No expiry");
      appendStatusCell(row, announcement.status);
      const actions = document.createElement("td");
      actions.className = "row-actions";
      if (announcement.status === "Published") {
        actions.append(makeActionButton("Archive", "text-button text-danger", () =>
          archiveAnnouncement(announcement)));
      }
      row.append(actions);
      rows.append(row);
    });
    document.getElementById("announcement-empty").hidden = feeData.announcements.length > 0;
  }

  function openAnnouncementDialog() {
    document.getElementById("announcement-form").reset();
    showMessage(document.getElementById("announcement-form-message"), "", false);
    document.getElementById("announcement-dialog").showModal();
  }

  async function archiveAnnouncement(announcement) {
    if (!window.confirm(`Archive "${announcement.title}"? It will no longer appear in family accounts.`)) {
      return;
    }
    try {
      await api("archiveAnnouncement", { id: announcement.id });
      await loadFeeData();
      showMessage(document.getElementById("announcement-message"), "Announcement archived.", false);
    } catch (error) {
      showMessage(document.getElementById("announcement-message"), error.message, true);
    }
  }

  function renderAssignments() {
    const rows = document.getElementById("assignment-rows");
    rows.replaceChildren();
    feeData.assignments.forEach((assignment) => {
      const row = document.createElement("tr");
      appendTextCell(row, assignment.studentName, "student-name");
      appendTextCell(row, assignment.feePlanName);
      appendTextCell(row, formatAmount(assignment.amount));
      appendTextCell(row, assignment.billingPeriod);
      appendTextCell(row, assignment.startDate);
      appendTextCell(row, assignment.endDate || "—");
      appendStatusCell(row, assignment.status);
      const actions = document.createElement("td");
      actions.className = "row-actions";
      if (assignment.status === "Active") {
        actions.append(makeActionButton("End", "text-button text-danger", () => endAssignment(assignment)));
      }
      row.append(actions);
      rows.append(row);
    });
    document.getElementById("assignment-empty").hidden = feeData.assignments.length > 0;
  }

  function appendStatusCell(row, status) {
    const cell = document.createElement("td");
    const badge = document.createElement("span");
    const statusClass = status === "Paid" || status === "Active"
      ? "status-active"
      : status === "Overdue" ? "status-overdue" : "status-inactive";
    badge.className = `status-badge ${statusClass}`;
    badge.textContent = status;
    cell.append(badge);
    row.append(cell);
    return cell;
  }

  function makeActionButton(label, className, handler) {
    const button = document.createElement("button");
    button.className = className;
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", handler);
    return button;
  }

  function renderInvoices() {
    const rows = document.getElementById("invoice-rows");
    const query = document.getElementById("invoice-search").value.trim().toLowerCase();
    const statusFilter = document.getElementById("invoice-status-filter").value;
    const invoices = feeData.invoices.filter((invoice) => {
      const matchesQuery = `${invoice.invoiceNumber} ${invoice.studentName}`.toLowerCase().includes(query);
      return matchesQuery && (!statusFilter || invoice.status === statusFilter);
    });
    rows.replaceChildren();
    invoices.slice().reverse().forEach((invoice) => {
      const row = document.createElement("tr");
      appendTextCell(row, invoice.invoiceNumber, "student-name");
      appendTextCell(row, invoice.studentName);
      appendTextCell(row, `${invoice.billingPeriod} · ${invoice.periodStart}–${invoice.periodEnd}`);
      appendTextCell(row, formatAmount(invoice.total));
      appendTextCell(row, formatAmount(invoice.paid));
      appendTextCell(row, formatAmount(invoice.balance), "amount-cell");
      appendTextCell(row, invoice.dueDate);
      appendStatusCell(row, invoice.status);
      const actions = document.createElement("td");
      actions.className = "row-actions";
      actions.append(makeActionButton("View", "text-button", () => openInvoiceDetails(invoice)));
      if (invoice.balance > 0) {
        actions.append(makeActionButton("Pay", "text-button", () => openPaymentDialog(invoice.id)));
      }
      row.append(actions);
      rows.append(row);
    });
    document.getElementById("invoice-empty").hidden = invoices.length > 0;
  }

  function remainingRefundable(payment) {
    const refunded = feeData.transactions
      .filter((transaction) => transaction.type === "Refund" && transaction.relatedTransactionId === payment.id)
      .reduce((sum, transaction) => sum + Number(transaction.amount || 0), 0);
    return Math.max(0, Math.round((payment.amount - refunded) * 100) / 100);
  }

  function allTransactions() {
    return feeData.transactions.concat(feeData.legacyPayments);
  }

  function renderTransactions() {
    const rows = document.getElementById("payment-rows");
    const query = document.getElementById("payment-search").value.trim().toLowerCase();
    const invoiceById = new Map(feeData.invoices.map((invoice) => [invoice.id, invoice]));
    const transactions = allTransactions().filter((transaction) => {
      const invoice = invoiceById.get(transaction.invoiceId);
      const studentName = invoice ? invoice.studentName : (transaction.studentName || "Legacy payment");
      const invoiceNumber = invoice ? invoice.invoiceNumber : "Unallocated";
      return `${transaction.type} ${studentName} ${invoiceNumber} ${transaction.reference || ""}`
        .toLowerCase().includes(query);
    });
    rows.replaceChildren();
    transactions.slice().sort((a, b) => b.transactionDate.localeCompare(a.transactionDate)).forEach((transaction) => {
      const row = document.createElement("tr");
      const invoice = invoiceById.get(transaction.invoiceId);
      appendTextCell(row, transaction.transactionDate);
      appendTextCell(row, transaction.type);
      appendTextCell(row, invoice ? invoice.studentName : (transaction.studentName || "Legacy payment"), "student-name");
      appendTextCell(row, invoice ? invoice.invoiceNumber : "Unallocated");
      const signedAmount = transaction.type === "Refund" ? -transaction.amount : transaction.amount;
      appendTextCell(row, formatAmount(signedAmount), transaction.type === "Refund" ? "amount-negative" : "amount-cell");
      appendTextCell(row, transaction.method || "—");
      appendTextCell(row, transaction.reference || "—");
      const actions = document.createElement("td");
      actions.className = "row-actions";
      actions.append(makeActionButton("Receipt", "text-button", () => openReceipt(transaction)));
      if (profile.role === "admin" && transaction.type === "Payment" && remainingRefundable(transaction) > 0) {
        actions.append(makeActionButton("Refund", "text-button text-danger", () => openRefundDialog(transaction)));
      }
      row.append(actions);
      rows.append(row);
    });
    document.getElementById("payment-empty").hidden = transactions.length > 0;

    const netReceived = allTransactions().reduce((sum, transaction) =>
      sum + (transaction.type === "Refund" ? -Number(transaction.amount || 0) : Number(transaction.amount || 0)), 0);
    document.getElementById("total-collected").textContent = formatAmount(netReceived);
    document.getElementById("payment-count").textContent =
      `${allTransactions().length} ${allTransactions().length === 1 ? "transaction" : "transactions"}`;
  }

  function withinDateRange(date, from, to) {
    return (!from || date >= from) && (!to || date <= to);
  }

  function renderReports() {
    if (!profile || (profile.role !== "admin" && profile.role !== "staff")) {
      return;
    }
    const from = document.getElementById("report-from").value;
    const to = document.getElementById("report-to").value;
    if (from && to && from > to) {
      showMessage(document.getElementById("report-message"), "The start date must be on or before the end date.", true);
      return;
    }
    showMessage(document.getElementById("report-message"), "", false);
    const transactions = allTransactions().filter((transaction) =>
      withinDateRange(transaction.transactionDate, from, to)
    );
    const netReceived = transactions.reduce((sum, transaction) =>
      sum + (transaction.type === "Refund" ? -Number(transaction.amount || 0) : Number(transaction.amount || 0)), 0);
    const relevantInvoices = feeData.invoices.filter((invoice) => withinDateRange(invoice.issuedAt, from, to));
    const outstanding = relevantInvoices.filter((invoice) => invoice.balance > 0);
    const overdue = outstanding.filter((invoice) => invoice.status === "Overdue");
    document.getElementById("report-collected").textContent = formatAmount(netReceived);
    document.getElementById("report-transaction-count").textContent =
      `${transactions.length} ${transactions.length === 1 ? "transaction" : "transactions"}`;
    document.getElementById("report-outstanding").textContent =
      formatAmount(outstanding.reduce((sum, invoice) => sum + invoice.balance, 0));
    document.getElementById("report-open-invoices").textContent =
      `${outstanding.length} open ${outstanding.length === 1 ? "invoice" : "invoices"}`;
    document.getElementById("report-overdue").textContent =
      formatAmount(overdue.reduce((sum, invoice) => sum + invoice.balance, 0));
    document.getElementById("report-overdue-invoices").textContent =
      `${overdue.length} overdue ${overdue.length === 1 ? "invoice" : "invoices"}`;
  }

  function csvCell(value) {
    let text = String(value == null ? "" : value);
    if (/^[=+\-@]/.test(text)) {
      text = "'" + text;
    }
    return `"${text.replace(/"/g, '""')}"`;
  }

  function exportReport() {
    const from = document.getElementById("report-from").value;
    const to = document.getElementById("report-to").value;
    if (from && to && from > to) {
      showMessage(document.getElementById("report-message"), "The start date must be on or before the end date.", true);
      return;
    }
    const headers = ["Record type", "Date", "Student", "Invoice", "Description", "Amount", "Balance", "Status", "Reference"];
    const lines = [headers.map(csvCell).join(",")];
    feeData.invoices.filter((invoice) => withinDateRange(invoice.issuedAt, from, to)).forEach((invoice) => {
      lines.push([
        "Invoice", invoice.issuedAt, invoice.studentName, invoice.invoiceNumber,
        invoice.lines.map((line) => line.description).join("; "), invoice.total,
        invoice.balance, invoice.status, ""
      ].map(csvCell).join(","));
    });
    allTransactions().filter((transaction) => withinDateRange(transaction.transactionDate, from, to)).forEach((transaction) => {
      const invoice = feeData.invoices.find((item) => item.id === transaction.invoiceId);
      lines.push([
        transaction.type, transaction.transactionDate,
        invoice ? invoice.studentName : (transaction.studentName || "Legacy payment"),
        invoice ? invoice.invoiceNumber : "Unallocated",
        transaction.reason || transaction.method,
        transaction.type === "Refund" ? -transaction.amount : transaction.amount,
        invoice ? invoice.balance : "",
        transaction.type, transaction.reference
      ].map(csvCell).join(","));
    });
    const blob = new Blob([`\uFEFF${lines.join("\r\n")}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `fee-report-${from || "all"}-to-${to || "all"}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function openStudentDialog(student) {
    studentForm.reset();
    showMessage(document.getElementById("form-message"), "", false);
    document.getElementById("student-id").value = student ? student.id : "";
    document.getElementById("student-name").value = student ? student.name : "";
    document.getElementById("student-class").value = student ? student.className : "";
    document.getElementById("guardian-name").value = student ? student.guardianName || "" : "";
    document.getElementById("guardian-relationship").value = student ? student.guardianRelationship || "" : "";
    document.getElementById("guardian-phone").value = student ? student.guardianPhone || "" : "";
    document.getElementById("guardian-email").value = student ? student.guardianEmail || "" : "";
    document.getElementById("student-status").value = student ? student.status : "Active";
    document.getElementById("dialog-title").textContent = student ? "Edit student" : "Add student";
    studentDialog.showModal();
  }

  function openFeePlanDialog(plan) {
    const form = document.getElementById("fee-plan-form");
    form.reset();
    showMessage(document.getElementById("fee-plan-form-message"), "", false);
    document.getElementById("fee-plan-id").value = plan ? plan.id : "";
    document.getElementById("fee-plan-name").value = plan ? plan.name : "";
    document.getElementById("fee-plan-amount").value = plan ? plan.amount : "";
    document.getElementById("fee-plan-period").value = plan ? plan.billingPeriod : "Monthly";
    document.getElementById("fee-plan-description").value = plan ? plan.description : "";
    document.getElementById("fee-plan-status").value = plan ? plan.status : "Active";
    document.getElementById("fee-plan-status-field").hidden = !plan;
    document.getElementById("fee-plan-dialog-title").textContent = plan ? "Edit fee plan" : "Add fee plan";
    document.getElementById("fee-plan-dialog").showModal();
  }

  function openAssignmentDialog() {
    const studentsSelect = document.getElementById("assignment-student");
    const plansSelect = document.getElementById("assignment-plan");
    studentsSelect.replaceChildren();
    plansSelect.replaceChildren();
    feeData.students.filter((student) => student.status === "Active").forEach((student) => {
      addOption(studentsSelect, student.id, `${student.name} · ${student.className}`);
    });
    feeData.feePlans.filter((plan) => plan.status === "Active").forEach((plan) => {
      addOption(plansSelect, plan.id, `${plan.name} · ${formatAmount(plan.amount)} / ${plan.billingPeriod.toLowerCase()}`);
    });
    document.getElementById("assignment-form").reset();
    document.getElementById("assignment-start").value = localDate();
    const unavailable = studentsSelect.options.length === 0 || plansSelect.options.length === 0;
    showMessage(document.getElementById("assignment-form-message"),
      unavailable ? "Add an active student and an active fee plan first." : "", unavailable);
    document.getElementById("save-assignment").disabled = unavailable;
    document.getElementById("assignment-dialog").showModal();
  }

  function addOption(select, value, label) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    select.append(option);
  }

  function openInvoiceGenerationDialog() {
    const today = localDate();
    const start = new Date();
    start.setDate(1);
    const nextMonth = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    document.getElementById("invoice-generation-form").reset();
    document.getElementById("invoice-billing-period").value = "Monthly";
    document.getElementById("invoice-period-start").value = localDate(start);
    document.getElementById("invoice-period-end").value = localDate(nextMonth);
    document.getElementById("invoice-due-date").value = shiftDate(today, 10);
    showMessage(document.getElementById("invoice-generation-message"), "", false);
    document.getElementById("invoice-generation-dialog").showModal();
  }

  function openPaymentDialog(invoiceId) {
    const select = document.getElementById("payment-invoice");
    select.replaceChildren();
    const openInvoices = feeData.invoices.filter((invoice) => invoice.balance > 0);
    openInvoices.forEach((invoice) => addOption(
      select,
      invoice.id,
      `${invoice.invoiceNumber} · ${invoice.studentName} · ${formatAmount(invoice.balance)} due`
    ));
    document.getElementById("payment-form").reset();
    const selected = openInvoices.find((invoice) => invoice.id === invoiceId) || openInvoices[0];
    if (selected) {
      select.value = selected.id;
      document.getElementById("payment-amount").max = selected.balance.toFixed(2);
      document.getElementById("payment-amount").value = selected.balance.toFixed(2);
    }
    document.getElementById("payment-date").value = localDate();
    showMessage(document.getElementById("payment-form-message"),
      selected ? "" : "There are no invoices with an outstanding balance.", !selected);
    document.getElementById("save-payment").disabled = !selected;
    selectedInvoiceId = selected ? selected.id : "";
    document.getElementById("payment-dialog").showModal();
  }

  function openRefundDialog(payment) {
    const remaining = remainingRefundable(payment);
    document.getElementById("refund-form").reset();
    document.getElementById("refund-payment-id").value = payment.id;
    document.getElementById("refund-original-payment").textContent =
      `Original payment ${formatAmount(payment.amount)} · refundable ${formatAmount(remaining)}`;
    document.getElementById("refund-amount").max = remaining.toFixed(2);
    document.getElementById("refund-amount").value = remaining.toFixed(2);
    document.getElementById("refund-date").value = localDate();
    showMessage(document.getElementById("refund-form-message"), "", false);
    document.getElementById("refund-dialog").showModal();
  }

  function openLateFeeSettings() {
    const settings = feeData.settings;
    document.getElementById("late-fee-form").reset();
    document.getElementById("school-settings-name").value = settings.schoolName || "";
    document.getElementById("school-settings-address").value = settings.schoolAddress || "";
    document.getElementById("late-fee-type").value = settings.lateFeeType || "fixed";
    document.getElementById("late-fee-value").value = settings.lateFeeValue || 0;
    document.getElementById("late-fee-grace-days").value = settings.lateFeeGraceDays || 0;
    document.getElementById("late-fee-cap").value = settings.lateFeeCap || 0;
    showMessage(document.getElementById("late-fee-form-message"), "", false);
    document.getElementById("late-fee-dialog").showModal();
  }

  function openInvoiceDetails(invoice) {
    selectedInvoiceId = invoice.id;
    document.getElementById("invoice-detail-title").textContent = invoice.invoiceNumber;
    document.getElementById("invoice-detail-subtitle").textContent =
      `${invoice.studentName} · ${invoice.billingPeriod} · ${invoice.periodStart} to ${invoice.periodEnd} · Due ${invoice.dueDate}`;
    document.getElementById("invoice-detail-total").textContent = formatAmount(invoice.total);
    document.getElementById("invoice-detail-paid").textContent = formatAmount(invoice.paid - invoice.refunded);
    document.getElementById("invoice-detail-balance").textContent = formatAmount(invoice.balance);
    document.getElementById("invoice-detail-payment").hidden = invoice.balance <= 0;
    showMessage(document.getElementById("invoice-detail-message"), "", false);

    const lines = document.getElementById("invoice-detail-lines");
    lines.replaceChildren();
    const appendPreviewCell = (row, value, label, className) => {
      appendTextCell(row, value, className);
      row.lastElementChild.dataset.label = label;
    };
    invoice.lines.forEach((line) => {
      const row = document.createElement("tr");
      appendPreviewCell(row, line.description, "Description");
      appendPreviewCell(row, line.lineType, "Type");
      appendPreviewCell(row, formatAmount(line.amount), "Amount", "amount-cell");
      lines.append(row);
    });

    const transactions = document.getElementById("invoice-detail-transactions");
    transactions.replaceChildren();
    feeData.transactions.filter((transaction) => transaction.invoiceId === invoice.id)
      .sort((a, b) => a.transactionDate.localeCompare(b.transactionDate))
      .forEach((transaction) => {
        const row = document.createElement("tr");
        appendPreviewCell(row, transaction.transactionDate, "Date");
        appendPreviewCell(row, transaction.type, "Type");
        const amount = transaction.type === "Refund" ? -transaction.amount : transaction.amount;
        appendPreviewCell(row, formatAmount(amount), "Amount", amount < 0 ? "amount-negative" : "amount-cell");
        appendPreviewCell(row, transaction.method, "Method");
        appendPreviewCell(row, transaction.reference || "—", "Reference");
        const actions = document.createElement("td");
        actions.dataset.label = "Actions";
        actions.append(makeActionButton("Receipt", "text-button", () => openReceipt(transaction)));
        if (profile.role === "admin" && transaction.type === "Payment" && remainingRefundable(transaction) > 0) {
          actions.append(makeActionButton("Refund", "text-button text-danger", () => openRefundDialog(transaction)));
        }
        row.append(actions);
        transactions.append(row);
      });
    document.getElementById("invoice-detail-dialog").showModal();
  }

  function openReceipt(transaction) {
    const invoice = feeData.invoices.find((item) => item.id === transaction.invoiceId);
    renderReceiptHeader();
    document.getElementById("receipt-number").textContent = transaction.id;
    document.getElementById("receipt-type").textContent = transaction.type === "Legacy" ? "Historical payment" : transaction.type;
    document.getElementById("receipt-student").textContent = invoice
      ? invoice.studentName
      : (transaction.studentName || "Unallocated");
    document.getElementById("receipt-invoice").textContent = invoice ? invoice.invoiceNumber : "Unallocated";
    document.getElementById("receipt-date").textContent = transaction.transactionDate;
    document.getElementById("receipt-method").textContent = transaction.method || "—";
    document.getElementById("receipt-reference").textContent = transaction.reference || "—";
    document.getElementById("receipt-reason").textContent = transaction.reason || "—";
    document.getElementById("receipt-amount").textContent = formatAmount(transaction.amount);
    currentReceipt = { kind: "transaction", transaction };
    document.getElementById("receipt-dialog").showModal();
  }

  function openInvoicePrint(invoice) {
    renderReceiptHeader();
    document.getElementById("receipt-number").textContent = invoice.invoiceNumber;
    document.getElementById("receipt-type").textContent = "Invoice";
    document.getElementById("receipt-student").textContent = invoice.studentName;
    document.getElementById("receipt-invoice").textContent = invoice.invoiceNumber;
    document.getElementById("receipt-date").textContent = `Issued ${invoice.issuedAt} · Due ${invoice.dueDate}`;
    document.getElementById("receipt-method").textContent = invoice.billingPeriod;
    document.getElementById("receipt-reference").textContent = invoice.lines.map((line) => line.description).join(", ");
    document.getElementById("receipt-reason").textContent = `Paid ${formatAmount(invoice.paid - invoice.refunded)} · Balance ${formatAmount(invoice.balance)}`;
    document.getElementById("receipt-amount").textContent = formatAmount(invoice.total);
    currentReceipt = { kind: "invoice", invoice };
    document.getElementById("receipt-dialog").showModal();
  }

  function renderReceiptHeader() {
    const settings = feeData.settings;
    document.getElementById("receipt-school-name").textContent =
      settings.schoolName || config.schoolName || "Student Management";
    const address = document.getElementById("receipt-school-address");
    address.textContent = settings.schoolAddress || "";
    address.hidden = !settings.schoolAddress;
  }

  async function endAssignment(assignment) {
    if (!window.confirm(`End ${assignment.feePlanName} for ${assignment.studentName}?`)) {
      return;
    }
    try {
      await api("endFeeAssignment", { id: assignment.id });
      await loadFeeData();
      showMessage(document.getElementById("assignment-message"), "Fee assignment ended.", false);
    } catch (error) {
      showMessage(document.getElementById("assignment-message"), error.message, true);
    }
  }

  async function deleteStudent(student) {
    if (!window.confirm(`Delete the record for ${student.name}? This cannot be undone.`)) {
      return;
    }
    try {
      await api("deleteStudent", { id: student.id });
      await loadStudents();
      showMessage(dashboardMessage, "Student record deleted.", false);
    } catch (error) {
      showMessage(dashboardMessage, error.message, true);
    }
  }

  function handleCredentialResponse(response) {
    if (!response || !response.credential) {
      showMessage(loginMessage, "Google sign-in did not return a credential.", true);
      return;
    }
    credential = response.credential;
    showMessage(loginMessage, "", false);
    loadStudents();
  }
  window.handleCredentialResponse = handleCredentialResponse;

  document.getElementById("sign-out").addEventListener("click", () => {
    credential = "";
    profile = null;
    students = [];
    Object.keys(feeData).forEach((key) => {
      feeData[key] = Array.isArray(feeData[key]) ? [] : {};
    });
    studentRows.replaceChildren();
    ["fee-plan-rows", "assignment-rows", "invoice-rows", "payment-rows"].forEach((id) =>
      document.getElementById(id).replaceChildren());
    setSignedIn(false);
    showMessage(loginMessage, "You have signed out.", false);
  });

  document.getElementById("tab-students").addEventListener("click", () => setActiveSection("students"));
  ["fee-plans", "assignments", "invoices", "payments", "reports", "announcements"].forEach((name) => {
    document.getElementById(`tab-${name}`).addEventListener("click", () => setActiveSection(name));
  });
  document.getElementById("add-announcement").addEventListener("click", openAnnouncementDialog);
  document.getElementById("close-announcement-dialog").addEventListener("click", () =>
    document.getElementById("announcement-dialog").close());
  document.getElementById("cancel-announcement-dialog").addEventListener("click", () =>
    document.getElementById("announcement-dialog").close());
  document.getElementById("add-student").addEventListener("click", () => openStudentDialog(null));
  document.getElementById("close-dialog").addEventListener("click", () => studentDialog.close());
  document.getElementById("cancel-dialog").addEventListener("click", () => studentDialog.close());
  searchInput.addEventListener("input", renderStudents);
  document.getElementById("payment-search").addEventListener("input", renderTransactions);
  document.getElementById("invoice-search").addEventListener("input", renderInvoices);
  document.getElementById("invoice-status-filter").addEventListener("change", renderInvoices);
  document.getElementById("report-from").addEventListener("change", renderReports);
  document.getElementById("report-to").addEventListener("change", renderReports);
  document.getElementById("export-fee-report").addEventListener("click", exportReport);
  document.getElementById("add-fee-plan").addEventListener("click", () => openFeePlanDialog(null));
  document.getElementById("add-assignment").addEventListener("click", openAssignmentDialog);
  document.getElementById("generate-invoices").addEventListener("click", openInvoiceGenerationDialog);
  document.getElementById("record-payment").addEventListener("click", () => openPaymentDialog(""));
  document.getElementById("late-fee-settings").addEventListener("click", openLateFeeSettings);
  document.getElementById("apply-late-fees").addEventListener("click", async () => {
    if (!window.confirm("Apply the configured late fee once to eligible overdue invoices?")) {
      return;
    }
    try {
      const result = await api("applyLateFees");
      await loadFeeData();
      showMessage(document.getElementById("invoice-message"),
        `${result.invoicesCharged} late fee(s) applied. Total: ${formatAmount(result.totalApplied)}.`, false);
    } catch (error) {
      showMessage(document.getElementById("invoice-message"), error.message, true);
    }
  });
  document.getElementById("close-fee-plan-dialog").addEventListener("click", () => document.getElementById("fee-plan-dialog").close());
  document.getElementById("cancel-fee-plan-dialog").addEventListener("click", () => document.getElementById("fee-plan-dialog").close());
  document.getElementById("close-assignment-dialog").addEventListener("click", () => document.getElementById("assignment-dialog").close());
  document.getElementById("cancel-assignment-dialog").addEventListener("click", () => document.getElementById("assignment-dialog").close());
  document.getElementById("close-invoice-generation").addEventListener("click", () => document.getElementById("invoice-generation-dialog").close());
  document.getElementById("cancel-invoice-generation").addEventListener("click", () => document.getElementById("invoice-generation-dialog").close());
  document.getElementById("close-payment-dialog").addEventListener("click", () => document.getElementById("payment-dialog").close());
  document.getElementById("cancel-payment-dialog").addEventListener("click", () => document.getElementById("payment-dialog").close());
  document.getElementById("close-refund-dialog").addEventListener("click", () => document.getElementById("refund-dialog").close());
  document.getElementById("cancel-refund-dialog").addEventListener("click", () => document.getElementById("refund-dialog").close());
  document.getElementById("close-late-fee-dialog").addEventListener("click", () => document.getElementById("late-fee-dialog").close());
  document.getElementById("cancel-late-fee-dialog").addEventListener("click", () => document.getElementById("late-fee-dialog").close());
  document.getElementById("close-invoice-detail").addEventListener("click", () => document.getElementById("invoice-detail-dialog").close());
  document.getElementById("close-receipt").addEventListener("click", () => document.getElementById("receipt-dialog").close());
  document.getElementById("print-receipt").addEventListener("click", () => window.print());
  document.getElementById("invoice-detail-print").addEventListener("click", () => {
    const invoice = feeData.invoices.find((item) => item.id === selectedInvoiceId);
    if (invoice) {
      openInvoicePrint(invoice);
    }
  });
  document.getElementById("invoice-detail-payment").addEventListener("click", () => {
    const invoiceId = selectedInvoiceId;
    document.getElementById("invoice-detail-dialog").close();
    openPaymentDialog(invoiceId);
  });

  studentForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = document.getElementById("save-student");
    saveButton.disabled = true;
    showMessage(document.getElementById("form-message"), "", false);
    try {
      await api("saveStudent", {
        id: document.getElementById("student-id").value,
        name: document.getElementById("student-name").value,
        className: document.getElementById("student-class").value,
        guardianName: document.getElementById("guardian-name").value,
        guardianRelationship: document.getElementById("guardian-relationship").value,
        guardianPhone: document.getElementById("guardian-phone").value,
        guardianEmail: document.getElementById("guardian-email").value,
        status: document.getElementById("student-status").value
      });
      studentDialog.close();
      await loadStudents();
      showMessage(dashboardMessage, "Student record saved.", false);
    } catch (error) {
      showMessage(document.getElementById("form-message"), error.message, true);
    } finally {
      saveButton.disabled = false;
    }
  });

  document.getElementById("fee-plan-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = document.getElementById("save-fee-plan");
    saveButton.disabled = true;
    showMessage(document.getElementById("fee-plan-form-message"), "", false);
    try {
      await api("saveFeePlan", {
        id: document.getElementById("fee-plan-id").value,
        name: document.getElementById("fee-plan-name").value,
        amount: Number(document.getElementById("fee-plan-amount").value),
        billingPeriod: document.getElementById("fee-plan-period").value,
        description: document.getElementById("fee-plan-description").value,
        status: document.getElementById("fee-plan-status").value
      });
      document.getElementById("fee-plan-dialog").close();
      await loadFeeData();
      showMessage(document.getElementById("fee-plan-message"), "Fee plan saved.", false);
    } catch (error) {
      showMessage(document.getElementById("fee-plan-form-message"), error.message, true);
    } finally {
      saveButton.disabled = false;
    }
  });

  document.getElementById("announcement-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = document.getElementById("save-announcement");
    saveButton.disabled = true;
    showMessage(document.getElementById("announcement-form-message"), "", false);
    try {
      await api("saveAnnouncement", {
        title: document.getElementById("announcement-title").value,
        message: document.getElementById("announcement-body").value,
        expiresAt: document.getElementById("announcement-expires-at").value
      });
      document.getElementById("announcement-dialog").close();
      await loadFeeData();
      setActiveSection("announcements");
      showMessage(document.getElementById("announcement-message"), "Announcement published.", false);
    } catch (error) {
      showMessage(document.getElementById("announcement-form-message"), error.message, true);
    } finally {
      saveButton.disabled = false;
    }
  });

  document.getElementById("assignment-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = document.getElementById("save-assignment");
    saveButton.disabled = true;
    try {
      await api("assignFeePlan", {
        studentId: document.getElementById("assignment-student").value,
        feePlanId: document.getElementById("assignment-plan").value,
        startDate: document.getElementById("assignment-start").value,
        endDate: document.getElementById("assignment-end").value
      });
      document.getElementById("assignment-dialog").close();
      await loadFeeData();
      showMessage(document.getElementById("assignment-message"), "Fee plan assigned.", false);
    } catch (error) {
      showMessage(document.getElementById("assignment-form-message"), error.message, true);
    } finally {
      saveButton.disabled = false;
    }
  });

  document.getElementById("invoice-generation-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = document.getElementById("run-invoice-generation");
    saveButton.disabled = true;
    showMessage(document.getElementById("invoice-generation-message"), "", false);
    try {
      const result = await api("generateInvoices", {
        billingPeriod: document.getElementById("invoice-billing-period").value,
        periodStart: document.getElementById("invoice-period-start").value,
        periodEnd: document.getElementById("invoice-period-end").value,
        dueDate: document.getElementById("invoice-due-date").value
      });
      document.getElementById("invoice-generation-dialog").close();
      await loadFeeData();
      setActiveSection("invoices");
      showMessage(document.getElementById("invoice-message"),
        `${result.invoicesCreated} invoice(s) created; ${result.linesAdded} fee line(s) added; ${result.assignmentsSkipped} duplicate assignment(s) skipped.`, false);
    } catch (error) {
      showMessage(document.getElementById("invoice-generation-message"), error.message, true);
    } finally {
      saveButton.disabled = false;
    }
  });

  document.getElementById("payment-invoice").addEventListener("change", (event) => {
    const invoice = feeData.invoices.find((item) => item.id === event.target.value);
    if (invoice) {
      document.getElementById("payment-amount").max = invoice.balance.toFixed(2);
      document.getElementById("payment-amount").value = invoice.balance.toFixed(2);
      selectedInvoiceId = invoice.id;
    }
  });
  document.getElementById("payment-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = document.getElementById("save-payment");
    saveButton.disabled = true;
    try {
      const result = await api("recordPayment", {
        invoiceId: document.getElementById("payment-invoice").value,
        amount: Number(document.getElementById("payment-amount").value),
        transactionDate: document.getElementById("payment-date").value,
        method: document.getElementById("payment-method").value,
        reference: document.getElementById("payment-reference").value
      });
      document.getElementById("payment-dialog").close();
      await loadFeeData();
      openReceipt(result.transaction);
      showMessage(document.getElementById("payment-message"), "Payment recorded.", false);
    } catch (error) {
      showMessage(document.getElementById("payment-form-message"), error.message, true);
    } finally {
      saveButton.disabled = false;
    }
  });

  document.getElementById("refund-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = document.getElementById("save-refund");
    saveButton.disabled = true;
    try {
      const result = await api("refundPayment", {
        paymentId: document.getElementById("refund-payment-id").value,
        amount: Number(document.getElementById("refund-amount").value),
        transactionDate: document.getElementById("refund-date").value,
        method: document.getElementById("refund-method").value,
        reference: document.getElementById("refund-reference").value,
        reason: document.getElementById("refund-reason").value
      });
      document.getElementById("refund-dialog").close();
      await loadFeeData();
      openReceipt(result.transaction);
      showMessage(document.getElementById("payment-message"), "Refund recorded as a separate transaction.", false);
    } catch (error) {
      showMessage(document.getElementById("refund-form-message"), error.message, true);
    } finally {
      saveButton.disabled = false;
    }
  });

  document.getElementById("late-fee-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = document.getElementById("save-late-fee-settings");
    saveButton.disabled = true;
    try {
      const result = await api("saveFeeSettings", {
        schoolName: document.getElementById("school-settings-name").value,
        schoolAddress: document.getElementById("school-settings-address").value,
        lateFeeType: document.getElementById("late-fee-type").value,
        lateFeeValue: Number(document.getElementById("late-fee-value").value),
        lateFeeGraceDays: Number(document.getElementById("late-fee-grace-days").value),
        lateFeeCap: Number(document.getElementById("late-fee-cap").value)
      });
      document.getElementById("late-fee-dialog").close();
      feeData.settings = result.settings;
      showMessage(document.getElementById("invoice-message"), "School and late-fee settings saved.", false);
    } catch (error) {
      showMessage(document.getElementById("late-fee-form-message"), error.message, true);
    } finally {
      saveButton.disabled = false;
    }
  });

  if (!config.googleClientId || !config.apiUrl) {
    showMessage(loginMessage, "Complete the setup in config.js before signing in.", true);
    return;
  }

  setCurrentMonthRange();
  const initializeSignIn = () => {
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      window.setTimeout(initializeSignIn, 100);
      return;
    }
    window.google.accounts.id.initialize({
      client_id: config.googleClientId,
      callback: handleCredentialResponse
    });
    window.google.accounts.id.renderButton(document.getElementById("google-signin"), {
      theme: "outline",
      size: "large",
      shape: "pill",
      text: "signin_with"
    });
  };
  initializeSignIn();
})();
