(() => {
  const config = window.APP_CONFIG || {};
  const loginPanel = document.getElementById("portal-login");
  const dashboard = document.getElementById("portal-dashboard");
  const loginMessage = document.getElementById("login-message");
  const portalMessage = document.getElementById("portal-message");
  const signOutButton = document.getElementById("portal-sign-out");
  const studentList = document.getElementById("student-list");
  const portalSectionNames = ["account", "plans", "announcements"];
  let credential = "";
  let portalData = null;

  document.getElementById("school-name").textContent = config.schoolName || "Student Management";

  function showMessage(element, text, isError) {
    element.textContent = text || "";
    element.classList.toggle("is-error", Boolean(isError && text));
    element.classList.toggle("is-success", Boolean(!isError && text));
  }

  function setActivePortalSection(section, moveFocus) {
    portalSectionNames.forEach((name) => {
      const selected = name === section;
      const tab = document.getElementById(`tab-${name}`);
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      document.getElementById(`panel-${name}`).hidden = !selected;
    });
    if (moveFocus) {
      document.getElementById(`tab-${section}`).focus();
    }
  }

  function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) {
      element.className = className;
    }
    if (text != null) {
      element.textContent = String(text);
    }
    return element;
  }

  function formatAmount(amount) {
    const value = Number(amount) || 0;
    if (config.currency) {
      try {
        return new Intl.NumberFormat(undefined, {
          style: "currency",
          currency: config.currency
        }).format(value);
      } catch {
        return `${value.toFixed(2)} ${config.currency}`;
      }
    }
    return value.toFixed(2);
  }

  function formatDate(value) {
    if (!value) {
      return "—";
    }
    const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) {
      return String(value);
    }
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
      .toLocaleDateString();
  }

  function formatPublishedAt(value) {
    const date = new Date(value);
    return value && !Number.isNaN(date.getTime()) ? date.toLocaleString() : "Recently published";
  }

  function renderAnnouncements(announcements) {
    const list = document.getElementById("announcement-list");
    const count = announcements.length;
    document.getElementById("announcement-count").textContent =
      `${count} ${count === 1 ? "notice" : "notices"}`;
    const tabCount = document.getElementById("announcement-tab-count");
    tabCount.textContent = count ? String(count) : "";
    tabCount.hidden = count === 0;
    list.replaceChildren();
    if (!count) {
      list.append(createElement("p", "empty-note", "There are no current announcements."));
      return;
    }

    announcements.forEach((announcement) => {
      const card = createElement("article", "announcement-card");
      const heading = createElement("h3", "", announcement.title);
      const metadata = [formatPublishedAt(announcement.publishedAt)];
      if (announcement.expiresAt) {
        metadata.push(`Expires ${formatDate(announcement.expiresAt)}`);
      }
      card.append(
        heading,
        createElement("p", "announcement-meta", metadata.join(" · ")),
        createElement("p", "announcement-message", announcement.message)
      );
      list.append(card);
    });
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

  function addSummaryCard(container, label, value) {
    const card = createElement("article", "summary-card");
    card.append(createElement("span", "", label), createElement("strong", "", value));
    container.append(card);
  }

  function appendEmptyNote(container, text) {
    container.append(createElement("p", "empty-note", text));
  }

  function renderStudentSummary(student) {
    const invoices = student.invoices || [];
    const currentPaid = invoices.reduce((sum, invoice) =>
      sum + Number(invoice.paid || 0) - Number(invoice.refunded || 0), 0);
    const balance = invoices.reduce((sum, invoice) => sum + Number(invoice.balance || 0), 0);
    const assignments = (student.assignments || []).filter((assignment) => assignment.status === "Active");
    const summary = createElement("div", "student-summary");
    [
      ["Active plans", assignments.length],
      ["Paid on invoices", formatAmount(currentPaid)],
      ["Balance due", formatAmount(balance)]
    ].forEach(([label, value]) => {
      const item = createElement("div");
      item.append(createElement("span", "", label), createElement("strong", "", value));
      summary.append(item);
    });
    return summary;
  }

  function renderAssignments(student, container) {
    const assignments = student.assignments || [];
    container.append(createElement("h3", "", "Your fee plans"));
    container.append(createElement("p", "section-intro",
      "Plans selected for this student are shown here."));
    if (!assignments.length) {
      appendEmptyNote(container, "No fee plans have been assigned yet.");
      return;
    }

    const list = createElement("div", "assignment-list");
    assignments.forEach((assignment) => {
      const item = createElement("div", "assignment-item");
      const details = createElement("div");
      details.append(
        createElement("strong", "", assignment.feePlanName),
        createElement("span", "supporting-text",
          `${formatAmount(assignment.amount)} · ${assignment.billingPeriod || "Fee plan"} · Starts ${formatDate(assignment.startDate)}`)
      );
      if (assignment.endDate) {
        details.append(createElement("span", "supporting-text", `Ends ${formatDate(assignment.endDate)}`));
      }
      const status = createElement("span",
        `status${assignment.status === "Active" ? "" : " status-inactive"}`,
        assignment.status);
      item.append(details, status);
      list.append(item);
    });
    container.append(list);
  }

  function renderAvailablePlans(student, container) {
    const plans = portalData.feePlans || [];
    container.append(createElement("h3", "", "Choose a fee plan"));
    container.append(createElement("p", "section-intro",
      "Choosing a plan assigns it to this student immediately. Invoices appear when the school bills the relevant period."));
    if (!plans.length) {
      appendEmptyNote(container, "There are no active fee plans available right now.");
      return;
    }

    const assignedPlanIds = new Set((student.assignments || [])
      .filter((assignment) => assignment.status === "Active")
      .map((assignment) => assignment.feePlanId));
    const grid = createElement("div", "plan-grid");
    plans.forEach((plan) => {
      const card = createElement("article", "plan-card");
      const heading = createElement("div", "plan-card-header");
      heading.append(createElement("h4", "", plan.name));
      card.append(
        heading,
        createElement("div", "plan-price", `${formatAmount(plan.amount)} `)
      );
      const price = card.querySelector(".plan-price");
      price.append(createElement("small", "", `/ ${plan.billingPeriod.toLowerCase()}`));
      card.append(createElement("p", "plan-description", plan.description || " "));

      const alreadyAssigned = assignedPlanIds.has(plan.id);
      const button = createElement("button", "button button-primary",
        alreadyAssigned ? "Already assigned" : student.status !== "Active" ? "Student inactive" : "Subscribe now");
      button.type = "button";
      button.disabled = alreadyAssigned || student.status !== "Active";
      button.addEventListener("click", () => subscribeStudent(student, plan, button));
      card.append(button);
      grid.append(card);
    });
    container.append(grid);
  }

  function renderInvoices(student, container) {
    const invoices = student.invoices || [];
    container.append(createElement("h3", "", "Invoices and due fees"));
    if (!invoices.length) {
      appendEmptyNote(container, "No invoices yet. The school will create them for the relevant billing period.");
      return;
    }

    const list = createElement("div", "invoice-list");
    invoices.slice().sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)))
      .forEach((invoice) => {
        const item = createElement("article", "invoice-item");
        const details = createElement("div", "invoice-main");
        details.append(
          createElement("strong", "", invoice.invoiceNumber),
          createElement("p", "", `${invoice.billingPeriod} · Issued ${formatDate(invoice.issuedAt)} · Due ${formatDate(invoice.dueDate)}`)
        );
        const statusClass = invoice.status === "Overdue" ? " invoice-status-overdue" : "";
        details.append(createElement("span", `invoice-status${statusClass}`, invoice.status));
        const amounts = createElement("div", "invoice-amounts");
        amounts.append(
          createElement("strong", "", formatAmount(invoice.balance)),
          createElement("span", "", `of ${formatAmount(invoice.total)} due`),
          createElement("span", "", `Paid ${formatAmount(Number(invoice.paid || 0) - Number(invoice.refunded || 0))}`)
        );
        item.append(details, amounts);
        list.append(item);
      });
    container.append(list);
  }

  function renderPayments(student, container) {
    container.append(createElement("h3", "", "Payment history"));
    const invoiceById = new Map((student.invoices || []).map((invoice) => [invoice.id, invoice]));
    const payments = (student.transactions || []).map((transaction) => {
      const invoice = invoiceById.get(transaction.invoiceId);
      return {
        date: transaction.transactionDate,
        type: transaction.type,
        description: `${invoice ? invoice.invoiceNumber : "Invoice"}${transaction.method ? ` · ${transaction.method}` : ""}`,
        amount: transaction.type === "Refund" ? -Number(transaction.amount) : Number(transaction.amount)
      };
    }).concat((student.legacyPayments || []).map((payment) => ({
      date: payment.transactionDate,
      type: "Historical payment",
      description: payment.feePlanName || payment.method || "Recorded payment",
      amount: Number(payment.amount) || 0
    }))).sort((a, b) => String(b.date).localeCompare(String(a.date)));

    if (!payments.length) {
      appendEmptyNote(container, "No payments have been recorded yet.");
      return;
    }

    const list = createElement("ul", "payment-list");
    payments.forEach((payment) => {
      const item = createElement("li", "payment-item");
      const details = createElement("div", "payment-main");
      details.append(
        createElement("strong", "", payment.type),
        createElement("p", "", `${formatDate(payment.date)} · ${payment.description}`)
      );
      const amountClass = payment.amount < 0 ? "payment-amount is-refund" : "payment-amount";
      const amount = payment.amount < 0 ? -payment.amount : payment.amount;
      item.append(details, createElement("span", amountClass,
        `${payment.amount < 0 ? "−" : ""}${formatAmount(amount)}`));
      list.append(item);
    });
    container.append(list);
  }

  function renderStudent(student) {
    const card = createElement("article", "student-card");
    const header = createElement("div", "student-heading");
    const identity = createElement("div");
    identity.append(
      createElement("p", "eyebrow", "STUDENT ACCOUNT"),
      createElement("h2", "", student.name),
      createElement("p", "student-class", student.className)
    );
    header.append(identity, createElement("span",
      `status${student.status === "Active" ? "" : " status-inactive"}`, student.status));
    card.append(header, renderStudentSummary(student));

    const assignments = createElement("section", "portal-section");
    renderAssignments(student, assignments);
    card.append(assignments);

    const invoices = createElement("section", "portal-section");
    renderInvoices(student, invoices);
    card.append(invoices);

    const payments = createElement("section", "portal-section");
    renderPayments(student, payments);
    card.append(payments);
    return card;
  }

  function renderPlanSelection(students) {
    const container = document.getElementById("plan-student-list");
    container.replaceChildren();
    if (!students.length) {
      appendEmptyNote(container, "No linked student accounts are available for plan selection.");
      return;
    }
    students.forEach((student) => {
      const card = createElement("article", "plan-student-card");
      const heading = createElement("div", "plan-student-heading");
      const identity = createElement("div");
      identity.append(
        createElement("h3", "", student.name),
        createElement("p", "student-class", student.className)
      );
      heading.append(identity, createElement("span",
        `status${student.status === "Active" ? "" : " status-inactive"}`, student.status));
      const planSection = createElement("section", "portal-section");
      renderAvailablePlans(student, planSection);
      card.append(heading, planSection);
      container.append(card);
    });
  }

  function needsPlanSelection(student) {
    return student.status === "Active" &&
      !(student.assignments || []).some((assignment) => assignment.status === "Active");
  }

  function renderPortal(data, activeSection) {
    portalData = data;
    loginPanel.hidden = true;
    dashboard.hidden = false;
    signOutButton.hidden = false;
    document.getElementById("account-email").textContent = data.profile.email;
    renderAnnouncements(data.announcements || []);

    const students = data.students || [];
    const studentsNeedingPlans = students.filter(needsPlanSelection);
    document.getElementById("tab-plans").hidden = studentsNeedingPlans.length === 0;
    const invoices = students.flatMap((student) => student.invoices || []);
    const legacyPayments = students.flatMap((student) => student.legacyPayments || []);
    const paid = invoices.reduce((sum, invoice) =>
      sum + Number(invoice.paid || 0) - Number(invoice.refunded || 0), 0) +
      legacyPayments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
    const balance = invoices.reduce((sum, invoice) => sum + Number(invoice.balance || 0), 0);
    const activePlans = students.reduce((sum, student) =>
      sum + (student.assignments || []).filter((assignment) => assignment.status === "Active").length, 0);

    const summary = document.getElementById("account-summary");
    summary.replaceChildren();
    addSummaryCard(summary, "Children linked", students.length);
    addSummaryCard(summary, "Active plans", activePlans);
    addSummaryCard(summary, "Payments recorded", formatAmount(paid));
    addSummaryCard(summary, "Balance due", formatAmount(balance));

    studentList.replaceChildren();
    students.forEach((student) => studentList.append(renderStudent(student)));
    renderPlanSelection(studentsNeedingPlans);
    setActivePortalSection(
      activeSection === "plans" && studentsNeedingPlans.length === 0
        ? "account"
        : activeSection || "account"
    );
  }

  async function loadPortalData() {
    showMessage(loginMessage, "Loading your account…", false);
    try {
      const data = await api("getStudentPortalData");
      renderPortal(data);
      showMessage(loginMessage, "", false);
      showMessage(portalMessage, "", false);
    } catch (error) {
      credential = "";
      dashboard.hidden = true;
      loginPanel.hidden = false;
      signOutButton.hidden = true;
      showMessage(loginMessage, error.message, true);
    }
  }

  async function subscribeStudent(student, plan, button) {
    if (!window.confirm(`Assign ${plan.name} to ${student.name} now? This immediately adds the plan to the student's account.`)) {
      return;
    }
    button.disabled = true;
    button.textContent = "Adding plan…";
    showMessage(portalMessage, "", false);
    try {
      const result = await api("subscribeStudentToPlan", {
        studentId: student.id,
        feePlanId: plan.id
      });
      student.assignments.push(result.assignment);
      renderPortal(portalData, "plans");
      showMessage(portalMessage, `${plan.name} is now assigned to ${student.name}.`, false);
    } catch (error) {
      button.disabled = false;
      button.textContent = "Subscribe now";
      showMessage(portalMessage, error.message, true);
    }
  }

  async function handleCredentialResponse(response) {
    if (!response || !response.credential) {
      showMessage(loginMessage, "Google sign-in did not return a credential.", true);
      return;
    }
    credential = response.credential;
    await loadPortalData();
  }
  window.handleStudentPortalCredential = handleCredentialResponse;

  portalSectionNames.forEach((section) => {
    document.getElementById(`tab-${section}`).addEventListener("click", () =>
      setActivePortalSection(section));
  });
  document.getElementById("portal-tabs").addEventListener("keydown", (event) => {
    const currentTab = event.target.closest('[role="tab"]');
    if (!currentTab) {
      return;
    }
    let nextIndex = portalSectionNames.indexOf(currentTab.id.replace("tab-", ""));
    if (event.key === "ArrowRight") {
      nextIndex = (nextIndex + 1) % portalSectionNames.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (nextIndex - 1 + portalSectionNames.length) % portalSectionNames.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = portalSectionNames.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    setActivePortalSection(portalSectionNames[nextIndex], true);
  });

  signOutButton.addEventListener("click", () => {
    credential = "";
    portalData = null;
    studentList.replaceChildren();
    dashboard.hidden = true;
    loginPanel.hidden = false;
    signOutButton.hidden = true;
    showMessage(loginMessage, "You have signed out.", false);
  });

  if (!config.googleClientId || !config.apiUrl) {
    showMessage(loginMessage, "Complete the setup in config.js before signing in.", true);
    return;
  }

  function initializeGoogleSignIn(attempt) {
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      if (attempt >= 50) {
        showMessage(loginMessage, "Google sign-in could not be loaded. Please reload this page and try again.", true);
        return;
      }
      window.setTimeout(() => initializeGoogleSignIn(attempt + 1), 100);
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
      text: "signin_with",
      width: 280
    });
  }

  initializeGoogleSignIn(0);
})();
