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

  document.getElementById("school-name").textContent = config.schoolName || "Student Management";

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
      setSignedIn(true);
      showMessage(dashboardMessage, "", false);
      renderStudents();
    } catch (error) {
      credential = "";
      profile = null;
      setSignedIn(false);
      showMessage(loginMessage, error.message, true);
    }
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
    rows.replaceChildren();
    setSignedIn(false);
    showMessage(loginMessage, "You have signed out.", false);
  });

  document.getElementById("add-student").addEventListener("click", () => openStudentDialog(null));
  document.getElementById("close-dialog").addEventListener("click", () => dialog.close());
  document.getElementById("cancel-dialog").addEventListener("click", () => dialog.close());
  searchInput.addEventListener("input", renderStudents);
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
