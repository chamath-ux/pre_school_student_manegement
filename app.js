(() => {
  const config = window.APP_CONFIG || {};
  const loginPanel = document.getElementById("login-panel");
  const dashboard = document.getElementById("dashboard");
  const loginMessage = document.getElementById("login-message");
  const dashboardMessage = document.getElementById("dashboard-message");
  const searchInput = document.getElementById("student-search");
  const rows = document.getElementById("student-rows");
  const dialog = document.getElementById("student-dialog");
  const form = document.getElementById("student-form");
  let credential = "";
  let profile = null;
  let students = [];
  let feeData = { feePlans: [], payments: [], students: [] };

  document.getElementById("school-name").textContent = config.schoolName || "Student Management";
  document.getElementById("fee-currency-label").textContent = config.currency ? `(${config.currency})` : "";
  document.getElementById("payment-currency-label").textContent = config.currency ? `(${config.currency})` : "";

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
    ["students", "fee-plans", "payments"].forEach((name) => {
      const selected = name === section;
      const tab = document.getElementById(`tab-${name}`);
      const panel = document.getElementById(`panel-${name}`);
      tab.classList.toggle("is-selected", selected);
      tab.setAttribute("aria-selected", String(selected));
      panel.hidden = !selected;
    });
  }

  function formatAmount(amount) {
    const currency = config.currency;
    if (currency) {
      try {
        return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
      } catch {
        return `${Number(amount).toFixed(2)} ${currency}`;
      }
    }
    return Number(amount).toFixed(2);
  }

  function appendTextCell(row, value, className) {
    const cell = document.createElement("td");
    if (className) {
      cell.className = className;
    }
    cell.textContent = value;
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

  function renderStudents() {
    const query = searchInput.value.trim().toLowerCase();
    const filtered = students.filter((student) =>
      `${student.name} ${student.className} ${student.status}`.toLowerCase().includes(query)
    );
    rows.replaceChildren();

    filtered.forEach((student) => {
      const row = document.createElement("tr");
      const nameCell = document.createElement("td");
      const name = document.createElement("span");
      name.className = "student-name";
      name.textContent = student.name;
      nameCell.append(name);

      const classCell = document.createElement("td");
      classCell.textContent = student.className;

      const statusCell = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `status-badge ${student.status === "Active" ? "status-active" : "status-inactive"}`;
      badge.textContent = student.status;
      statusCell.append(badge);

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

      row.append(nameCell, classCell, statusCell, actionsCell);
      rows.append(row);
    });

    document.getElementById("student-count").textContent =
      `${filtered.length} ${filtered.length === 1 ? "student" : "students"}`;
    document.getElementById("empty-state").hidden = filtered.length !== 0;
  }

  async function loadStudents() {
    showMessage(dashboardMessage, "Loading student records…", false);
    try {
      const result = await api("listStudents");
      profile = result.profile;
      students = result.students;
      document.getElementById("signed-in-as").textContent = `${profile.email} · ${profile.role}`;
      const canEdit = profile.role === "admin" || profile.role === "staff";
      document.getElementById("add-student").hidden = !canEdit;
      document.getElementById("tab-fee-plans").hidden = !canEdit;
      document.getElementById("tab-payments").hidden = !canEdit;
      setSignedIn(true);
      setActiveSection("students");
      showMessage(dashboardMessage, "", false);
      renderStudents();
      feeData = { feePlans: [], payments: [], students: [] };
      if (canEdit) {
        try {
          await loadFeeData();
        } catch (error) {
          showMessage(document.getElementById("fee-plan-message"), error.message, true);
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
    feeData = result;
    renderFeePlans();
    renderPayments();
  }

  function renderFeePlans() {
    const planRows = document.getElementById("fee-plan-rows");
    planRows.replaceChildren();
    feeData.feePlans.forEach((plan) => {
      const row = document.createElement("tr");
      const planCell = appendTextCell(row, plan.name, "student-name");
      if (plan.description) {
        const description = document.createElement("span");
        description.className = "table-subtext";
        description.textContent = plan.description;
        planCell.append(description);
      }
      appendTextCell(row, formatAmount(plan.amount));
      appendTextCell(row, plan.billingPeriod);
      const statusCell = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `status-badge ${plan.status === "Active" ? "status-active" : "status-inactive"}`;
      badge.textContent = plan.status;
      statusCell.append(badge);
      row.append(statusCell);

      const actionsCell = document.createElement("td");
      actionsCell.className = "row-actions";
      const editButton = document.createElement("button");
      editButton.className = "text-button";
      editButton.type = "button";
      editButton.textContent = "Edit";
      editButton.addEventListener("click", () => openFeePlanDialog(plan));
      actionsCell.append(editButton);
      row.append(actionsCell);
      planRows.append(row);
    });
    document.getElementById("fee-plan-empty").hidden = feeData.feePlans.length !== 0;
  }

  function renderPayments() {
    const paymentRows = document.getElementById("payment-rows");
    const query = document.getElementById("payment-search").value.trim().toLowerCase();
    const studentNames = new Map(feeData.students.map((student) => [student.id, student.name]));
    const planNames = new Map(feeData.feePlans.map((plan) => [plan.id, plan.name]));
    const filtered = feeData.payments.filter((payment) => {
      const searchText = [
        payment.studentName || studentNames.get(payment.studentId) || "Unknown student",
        payment.feePlanName || planNames.get(payment.feePlanId) || "Unknown fee plan",
        payment.reference,
        payment.method
      ].join(" ").toLowerCase();
      return searchText.includes(query);
    });
    paymentRows.replaceChildren();

    filtered.slice().reverse().forEach((payment) => {
      const row = document.createElement("tr");
      appendTextCell(row, payment.paidAt);
      appendTextCell(row, payment.studentName || studentNames.get(payment.studentId) || "Unknown student", "student-name");
      appendTextCell(row, payment.feePlanName || planNames.get(payment.feePlanId) || "Unknown fee plan");
      appendTextCell(row, formatAmount(payment.amount), "amount-cell");
      appendTextCell(row, payment.method);
      appendTextCell(row, payment.reference || "—");
      paymentRows.append(row);
    });

    const total = feeData.payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    document.getElementById("total-collected").textContent = formatAmount(total);
    document.getElementById("payment-count").textContent =
      `${feeData.payments.length} ${feeData.payments.length === 1 ? "payment" : "payments"}`;
    document.getElementById("payment-empty").hidden = filtered.length !== 0;
  }

  function openFeePlanDialog(plan) {
    const planForm = document.getElementById("fee-plan-form");
    planForm.reset();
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

  function openPaymentDialog() {
    const studentSelect = document.getElementById("payment-student");
    const planSelect = document.getElementById("payment-plan");
    studentSelect.replaceChildren();
    planSelect.replaceChildren();
    feeData.students.forEach((student) => {
      const option = document.createElement("option");
      option.value = student.id;
      option.textContent = `${student.name} · ${student.className}`;
      studentSelect.append(option);
    });
    feeData.feePlans.filter((plan) => plan.status === "Active").forEach((plan) => {
      const option = document.createElement("option");
      option.value = plan.id;
      option.textContent = `${plan.name} · ${formatAmount(plan.amount)} / ${plan.billingPeriod.toLowerCase()}`;
      planSelect.append(option);
    });
    document.getElementById("payment-form").reset();
    document.getElementById("payment-date").value = new Date(
      Date.now() - new Date().getTimezoneOffset() * 60000
    ).toISOString().slice(0, 10);
    const cannotRecord = feeData.students.length === 0 || planSelect.options.length === 0;
    showMessage(
      document.getElementById("payment-form-message"),
      cannotRecord ? "Add a student and an active fee plan before recording a payment." : "",
      cannotRecord
    );
    document.getElementById("save-payment").disabled = cannotRecord;
    document.getElementById("payment-dialog").showModal();
  }

  function openStudentDialog(student) {
    form.reset();
    showMessage(document.getElementById("form-message"), "", false);
    document.getElementById("student-id").value = student ? student.id : "";
    document.getElementById("student-name").value = student ? student.name : "";
    document.getElementById("student-class").value = student ? student.className : "";
    document.getElementById("student-status").value = student ? student.status : "Active";
    document.getElementById("dialog-title").textContent = student ? "Edit student" : "Add student";
    dialog.showModal();
  }

  async function deleteStudent(student) {
    if (!window.confirm(`Delete the record for ${student.name}? This cannot be undone.`)) {
      return;
    }
    try {
      await api("deleteStudent", { id: student.id });
      students = students.filter((item) => item.id !== student.id);
      renderStudents();
      showMessage(dashboardMessage, "Student record deleted.", false);
    } catch (error) {
      showMessage(dashboardMessage, error.message, true);
    }
  }

  window.handleCredentialResponse = (response) => {
    if (!response || !response.credential) {
      showMessage(loginMessage, "Google sign-in did not return a credential.", true);
      return;
    }
    credential = response.credential;
    showMessage(loginMessage, "", false);
    loadStudents();
  };

  document.getElementById("sign-out").addEventListener("click", () => {
    credential = "";
    profile = null;
    students = [];
    feeData = { feePlans: [], payments: [], students: [] };
    rows.replaceChildren();
    document.getElementById("fee-plan-rows").replaceChildren();
    document.getElementById("payment-rows").replaceChildren();
    setSignedIn(false);
    showMessage(loginMessage, "You have signed out.", false);
  });

  document.getElementById("tab-students").addEventListener("click", () => setActiveSection("students"));
  document.getElementById("tab-fee-plans").addEventListener("click", () => setActiveSection("fee-plans"));
  document.getElementById("tab-payments").addEventListener("click", () => setActiveSection("payments"));
  document.getElementById("add-student").addEventListener("click", () => openStudentDialog(null));
  document.getElementById("close-dialog").addEventListener("click", () => dialog.close());
  document.getElementById("cancel-dialog").addEventListener("click", () => dialog.close());
  searchInput.addEventListener("input", renderStudents);
  document.getElementById("payment-search").addEventListener("input", renderPayments);
  document.getElementById("add-fee-plan").addEventListener("click", () => openFeePlanDialog(null));
  document.getElementById("close-fee-plan-dialog").addEventListener("click", () => document.getElementById("fee-plan-dialog").close());
  document.getElementById("cancel-fee-plan-dialog").addEventListener("click", () => document.getElementById("fee-plan-dialog").close());
  document.getElementById("record-payment").addEventListener("click", openPaymentDialog);
  document.getElementById("close-payment-dialog").addEventListener("click", () => document.getElementById("payment-dialog").close());
  document.getElementById("cancel-payment-dialog").addEventListener("click", () => document.getElementById("payment-dialog").close());
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = document.getElementById("save-student");
    saveButton.disabled = true;
    showMessage(document.getElementById("form-message"), "", false);
    try {
      await api("saveStudent", {
        id: document.getElementById("student-id").value,
        name: document.getElementById("student-name").value,
        className: document.getElementById("student-class").value,
        status: document.getElementById("student-status").value
      });
      dialog.close();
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

  document.getElementById("payment-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const saveButton = document.getElementById("save-payment");
    saveButton.disabled = true;
    showMessage(document.getElementById("payment-form-message"), "", false);
    try {
      await api("recordPayment", {
        studentId: document.getElementById("payment-student").value,
        feePlanId: document.getElementById("payment-plan").value,
        amount: Number(document.getElementById("payment-amount").value),
        paidAt: document.getElementById("payment-date").value,
        method: document.getElementById("payment-method").value,
        reference: document.getElementById("payment-reference").value
      });
      document.getElementById("payment-dialog").close();
      await loadFeeData();
      showMessage(document.getElementById("payment-message"), "Payment recorded successfully.", false);
    } catch (error) {
      showMessage(document.getElementById("payment-form-message"), error.message, true);
    } finally {
      saveButton.disabled = false;
    }
  });

  if (!config.googleClientId || !config.apiUrl) {
    showMessage(loginMessage, "Complete the setup in config.js before signing in.", true);
    return;
  }

  const initializeSignIn = () => {
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      window.setTimeout(initializeSignIn, 100);
      return;
    }
    window.google.accounts.id.initialize({
      client_id: config.googleClientId,
      callback: window.handleCredentialResponse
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
