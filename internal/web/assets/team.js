// SPDX-License-Identifier: LicenseRef-Mesh-Sustainable-Use-License
// Copyright (C) 2026 Bright Interaction AB
(function () {
  "use strict";
  const Mesh = (window.Mesh = window.Mesh || {});
  Mesh.views = Mesh.views || {};

  const memberRoles = ["member", "viewer", "curator"];
  const adminRoles = ["admin", "owner"];
  const roleLabels = { owner: "Owner", admin: "Admin", curator: "Curator", member: "Member", viewer: "Viewer" };
  const accessLabels = { r: "Read", rw: "Read and write" };
  const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
  const aiSetupText = {
    en: {
      title: "Connect your AI",
      approval: "Use the Mesh URL in your AI client’s MCP setup. Sign in with your team account when prompted and review the requested access before approving.",
      resource: "Mesh MCP URL",
      copy: "Copy Mesh URL",
      chatGPTGuide: "Open ChatGPT setup guide",
      claudeGuide: "Open Claude setup guide",
      disclosure: "Your AI provider receives the notes and other tool results you ask it to use.",
      local: "On a device with this vault synced, add Mesh as a command-based MCP server in your AI client.",
      vaultPath: "/path/to/your/vault",
      copied: "Mesh URL copied.",
      copyManually: "Copy the selected Mesh URL.",
    },
    sv: {
      title: "Anslut din AI",
      approval: "Använd Mesh-adressen när du konfigurerar MCP i din AI-klient. Logga in med ditt teamkonto när du uppmanas och granska den begärda åtkomsten innan du godkänner.",
      resource: "Mesh MCP-adress",
      copy: "Kopiera Mesh-adressen",
      chatGPTGuide: "Öppna installationsguiden för ChatGPT",
      claudeGuide: "Öppna installationsguiden för Claude",
      disclosure: "Din AI-leverantör får de anteckningar och andra verktygsresultat som du ber den att använda.",
      local: "På en enhet där valvet är synkat kan du lägga till Mesh som en kommandobaserad MCP-server i din AI-klient.",
      vaultPath: "/sökväg/till/ditt/valv",
      copied: "Mesh-adressen kopierades.",
      copyManually: "Kopiera den markerade Mesh-adressen.",
    },
  };
  let activeView;

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[c]);
  }

  function option(value, selected, label = value) {
    return '<option value="' + esc(value) + '"' + (value === selected ? " selected" : "") + ">" + esc(label) + "</option>";
  }

  function scopeLabel(scope) {
    return scope === "dev" ? "Full vault (dev)" : scope || "Unassigned";
  }

  function memberScope(member) {
    return member.scope_assigned === false ? "" : member.scope;
  }

  function memberName(member) {
    return member.user || "Unnamed member";
  }

  function identified(action, id, label, name) {
    return '<button type="button" class="btn ghost" data-action="' + action + '" data-id="' + esc(id) +
      '" aria-label="' + esc(label + " " + name) + '">' + esc(label) + "</button>";
  }

  function sectionMessage(message) {
    return '<p class="team-empty">' + esc(message) + "</p>";
  }

  function privateLink(raw) {
    if (!raw) return "";
    try {
      const url = new URL(raw, location.origin);
      return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  function setupURL(raw) {
    if (typeof raw !== "string" || /[?#]/.test(raw)) return "";
    try {
      const url = new URL(raw);
      return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
    } catch (_) {
      return "";
    }
  }

  function draftLink(email, link, join) {
    const subject = encodeURIComponent("Join our Mesh vault");
    const body = encodeURIComponent("Use this private link to join our Mesh vault:\n\n" + link + (join ? "\n\n" + join : ""));
    return "mailto:" + encodeURIComponent(email) + "?subject=" + subject + "&body=" + body;
  }

  async function teamAPI(M, path, signal, method = "GET", body) {
    const options = { method, credentials: "same-origin", cache: "no-store", signal };
    if (body) {
      options.headers = { "Content-Type": "application/json" };
      options.body = JSON.stringify(body);
    }
    const response = await fetch(new URL(path, location.origin), options);
    if (response.status === 401 && typeof M.showLogin === "function") M.showLogin();
    if (response.status === 204) return null;
    const json = (response.headers.get("Content-Type") || "").includes("application/json");
    const payload = json ? await response.json() : null;
    if (!response.ok) {
      const message = typeof payload?.error === "string" ? payload.error : "Request failed (" + response.status + ").";
      throw Object.assign(new Error(message), { status: response.status });
    }
    if (!json) throw new Error("Mesh returned an unexpected response.");
    return payload;
  }

  Mesh.closeTeam = function () {
    if (!activeView) return;
    activeView.close();
    activeView = null;
  };

  Mesh.views.team = function (el, M) {
    if (activeView?.el === el) return;
    Mesh.closeTeam();
    const controller = new AbortController();
    const api = (path, method, body) => teamAPI(M, path, controller.signal, method, body);
    el.innerHTML = [
      '<div class="panel-inner team-panel">',
      '<header class="team-header"><div><h1 class="panel-title">Team access</h1><p class="panel-lead">Manage who can join this vault and what they can access.</p></div>',
      '<button type="button" class="btn" data-action="add-member" aria-describedby="team-add-blocked" hidden>Add member</button></header>',
      '<nav class="team-nav" aria-label="Team access">',
      '<button type="button" class="btn ghost" data-view="members" aria-current="page">Members</button>',
      '<button type="button" class="btn ghost" data-view="permissions" hidden>Permissions</button></nav>',
      '<p class="team-status" data-team-status role="status" aria-live="polite"></p>',
      '<div data-team-view="members">',
      '<p id="team-add-blocked" class="team-help" hidden></p>',
      '<section class="set-group team-section" data-team-ai-setup aria-labelledby="team-ai-title" hidden></section>',
      '<section class="set-group team-section" aria-labelledby="team-members-title"><div class="team-section-heading">',
      '<h2 id="team-members-title">Members</h2><p class="set-status" data-team-seats></p></div>',
      '<div data-team-members aria-busy="true">' + sectionMessage("Loading members…") + '</div></section>',
      '<section class="set-group team-section" data-invitations-section hidden aria-labelledby="team-invitations-title">',
      '<div class="team-section-heading"><h2 id="team-invitations-title">Pending invitations</h2>',
      '<button type="button" class="btn ghost" data-action="refresh-invites">Refresh invitations</button></div>',
      '<div data-team-invites></div></section></div>',
      '<div data-team-view="permissions" hidden>',
      '<div class="team-permissions-tools"><button type="button" class="btn ghost" data-action="refresh-permissions">Refresh permissions</button></div>',
      '<section class="set-group team-section" aria-labelledby="team-scopes-title"><div class="team-section-heading">',
      '<h2 id="team-scopes-title">Vault scopes</h2><button type="button" class="btn ghost" data-action="add-scope" disabled>Add scope</button></div>',
      '<p class="team-help">A scope controls which sets of notes its members can access. Folder rules apply within that access.</p>',
      '<div data-team-scopes></div></section>',
      '<section class="set-group team-section" aria-labelledby="team-folders-title"><div class="team-section-heading">',
      '<h2 id="team-folders-title">Folder permissions</h2>',
      '<button type="button" class="btn ghost" data-action="add-folder" disabled>Add folder rule</button></div>',
      '<p class="team-help">Give a role, scope or member access to a governed folder. When you enable folder rules, connect your AI through MCP on a synced vault.</p>',
      '<div data-team-folders></div></section></div>',
      '<p class="team-advanced" hidden><a href="/team?view=advanced">Audit, integrations and data</a></p>',
      '<dialog class="mesh-update-dialog team-dialog" aria-labelledby="team-dialog-title"></dialog></div>',
    ].join("");

    const panel = el.querySelector(".team-panel");
    const dialog = panel.querySelector("dialog");
    const status = panel.querySelector("[data-team-status]");
    const add = panel.querySelector('[data-action="add-member"]');
    const permissionsTab = panel.querySelector('[data-view="permissions"]');
    const invitationsSection = panel.querySelector("[data-invitations-section]");
    const memberList = panel.querySelector("[data-team-members]");
    const aiSetup = panel.querySelector("[data-team-ai-setup]");
    const inviteList = panel.querySelector("[data-team-invites]");
    const scopeList = panel.querySelector("[data-team-scopes]");
    const folderList = panel.querySelector("[data-team-folders]");
    const addScope = panel.querySelector('[data-action="add-scope"]');
    const addFolder = panel.querySelector('[data-action="add-folder"]');
    const state = { active: "members", members: [], invites: [], scopes: [], grants: [], acls: [] };
    let dialogBusy = false;
    let restoreFocus;

    activeView = {
      el,
      close() {
        controller.abort();
        if (dialog.open) dialog.close();
        el.replaceChildren();
      },
    };

    const owner = () => state.me?.role === "owner";
    const admin = () => adminRoles.includes(state.me?.role);
    const roles = () => owner() ? [...memberRoles, ...adminRoles] : memberRoles;
    const scopes = () => state.scopes.filter(scope => owner() || scope !== "dev");
    const ownsLastOwner = member => member.role === "owner" && state.members.filter(m => m.role === "owner").length === 1;
    const canManage = member => admin() && (owner() || !adminRoles.includes(member.role));
    const canChangeRole = member => canManage(member) && member.id !== state.me.id && !ownsLastOwner(member);
    const canRemove = member => canChangeRole(member);
    const canChangeScope = member => canManage(member) && scopes().some(scope => scope !== memberScope(member));

    function message(text, error = false, target = status) {
      if (controller.signal.aborted) return;
      target.textContent = text;
      target.classList.toggle("team-error", error);
    }

    function failure(error, fallback) {
      return error.status ? error.message : fallback;
    }

    function updateMemberActions() {
      add.hidden = !admin();
      add.disabled = !scopes().length || (state.seatsMax > 0 && state.seatsUsed >= state.seatsMax);
      const addBlocked = panel.querySelector("#team-add-blocked");
      addBlocked.hidden = !admin() || !add.disabled;
      addBlocked.textContent = !scopes().length ? "Add a vault scope in Permissions before inviting a member." : "All seats are in use.";
    }

    function renderMembers() {
      const seats = panel.querySelector("[data-team-seats]");
      seats.textContent = state.seatsMax > 0 ? state.seatsUsed + " of " + state.seatsMax + " seats in use" : state.members.length + " members";
      updateMemberActions();
      permissionsTab.hidden = !admin();
      invitationsSection.hidden = !admin();
      panel.querySelector(".team-advanced").hidden = !state.me.role;
      if (!admin()) inviteList.replaceChildren();
      memberList.innerHTML = state.members.length ? '<ul class="team-list">' + state.members.map(member => {
        const hostname = memberName(member);
        const own = member.id === state.me.id ? '<span class="team-you">You</span>' : "";
        const action = canChangeRole(member) || canChangeScope(member) || canRemove(member)
          ? identified("manage-member", member.id, "Manage", hostname) : "";
        return '<li class="team-row"><div class="team-identity"><strong>' + esc(hostname) + "</strong>" + own +
          '<span class="team-email">' + esc(member.email || "No email linked") + '</span></div>' +
          '<div class="team-access"><span>' + esc(roleLabels[member.role] || member.role) + '</span><span>' +
          esc(scopeLabel(memberScope(member))) + '</span></div>' + action + '</li>';
      }).join("") + "</ul>" : sectionMessage("No members yet.");
    }

    function renderAISetup(setup) {
      const text = aiSetupText[/^sv(?:-|$)/i.test(navigator.language) ? "sv" : "en"];
      const resource = setupURL(setup?.resource_url);
      const guides = [
        [text.chatGPTGuide, setupURL(setup?.chatgpt_guide)],
        [text.claudeGuide, setupURL(setup?.claude_guide)],
      ].filter(([, href]) => href);
      aiSetup.innerHTML = [
        '<h2 id="team-ai-title">' + esc(text.title) + '</h2>',
        resource ? '<p class="team-help">' + esc(text.approval) + '</p>' : "",
        resource ? '<div class="team-actions"><label>' + esc(text.resource) + '<input data-mesh-mcp-url readonly value="' +
          esc(resource) + '"></label><button type="button" class="btn ghost" data-copy-mesh-mcp>' + esc(text.copy) + '</button></div>' : "",
        resource && guides.length ? '<div class="team-actions">' + guides.map(([label, href]) =>
          '<a class="btn ghost" target="_blank" rel="noopener noreferrer" href="' + esc(href) + '">' + esc(label) + '</a>').join("") + '</div>' : "",
        '<p class="team-help">' + esc(text.disclosure) + '</p>',
        '<p class="team-help">' + esc(text.local) + '</p>',
        '<p><code>mesh mcp --vault "' + esc(text.vaultPath) + '"</code></p>',
      ].join("");
      aiSetup.hidden = false;
      aiSetup.querySelector("[data-copy-mesh-mcp]")?.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(resource);
          message(text.copied);
        } catch (_) {
          const input = aiSetup.querySelector("[data-mesh-mcp-url]");
          input?.focus();
          input?.select();
          message(text.copyManually);
        }
      });
    }

    let memberRefresh = 0;
    async function loadMembers() {
      const refresh = ++memberRefresh;
      memberList.setAttribute("aria-busy", "true");
      add.disabled = true;
      memberList.innerHTML = sectionMessage("Loading members…");
      aiSetup.hidden = true;
      aiSetup.replaceChildren();
      try {
        const result = await api("/team/members");
        if (refresh !== memberRefresh || controller.signal.aborted) return;
        // This response supplies the acting role and the authorized member projection.
        state.me = result.me || {};
        state.members = result.members || [];
        state.scopes = result.scopes || [];
        state.seatsUsed = result.seats_used;
        state.seatsMax = result.seats_max;
        state.emailAvailable = result.invitation_email_available === true;
        renderMembers();
        if (state.me.id) renderAISetup(result.ai_setup);
        if (admin()) loadInvites();
        else if (state.active === "permissions") selectView("members");
      } catch (error) {
        if (refresh !== memberRefresh || controller.signal.aborted) return;
        state.me = null;
        add.hidden = true;
        panel.querySelector("#team-add-blocked").hidden = true;
        permissionsTab.hidden = true;
        invitationsSection.hidden = true;
        if (state.active === "permissions") selectView("members");
        memberList.innerHTML = '<div class="team-load-error">' +
          sectionMessage(failure(error, "Could not load members.")) +
          '<button type="button" class="btn ghost" data-action="refresh-members">Try again</button></div>';
      } finally {
        if (refresh === memberRefresh) memberList.removeAttribute("aria-busy");
      }
    }

    let inviteRefresh = 0;
    async function loadInvites() {
      if (!admin()) return;
      const refresh = ++inviteRefresh;
      inviteList.setAttribute("aria-busy", "true");
      inviteList.innerHTML = sectionMessage("Loading invitations…");
      try {
        const result = await api("/v1/invites");
        if (refresh !== inviteRefresh || controller.signal.aborted || !admin()) return;
        state.invites = result.invitations || [];
        const rows = state.invites.map(invite => {
          const name = memberName(invite);
          const expires = new Date(Number(invite.expires_at) * 1000);
          const expiry = Number.isFinite(expires.getTime()) ? "Expires " + dates.format(expires) : "";
          return '<li class="team-row"><div class="team-identity"><strong>' + esc(name) + '</strong><span class="team-email">' +
            esc(invite.email || "Link invitation") + '</span></div><div class="team-access"><span>' +
            esc(roleLabels[invite.role] || invite.role) + ' · ' + esc(scopeLabel(invite.scope)) + '</span><span>' +
            esc(expiry) + '</span></div>' + (invite.can_revoke ? identified("revoke-invite", invite.id, "Revoke invitation", "for " + name) : "") +
            "</li>";
        });
        inviteList.innerHTML = rows.length ? '<ul class="team-list">' + rows.join("") + "</ul>" : sectionMessage("No pending invitations.");
        if (result.truncated) inviteList.insertAdjacentHTML("beforeend", sectionMessage("Showing the most recent 100 pending invitations."));
      } catch (error) {
        if (refresh === inviteRefresh && !controller.signal.aborted) inviteList.innerHTML =
          sectionMessage(failure(error, "Could not load invitations. Use Refresh invitations to try again."));
      } finally {
        if (refresh === inviteRefresh) inviteList.removeAttribute("aria-busy");
      }
    }

    function selectView(view) {
      if (view === "permissions" && !admin()) return;
      if (view === state.active) return;
      state.active = view;
      panel.querySelectorAll("[data-team-view]").forEach(section => { section.hidden = section.dataset.teamView !== view; });
      panel.querySelectorAll(".team-nav button").forEach(button => {
        if (button.dataset.view === view) button.setAttribute("aria-current", "page");
        else button.removeAttribute("aria-current");
      });
      message("");
      if (view === "permissions") loadPermissions();
      else if (state.me) loadMembers();
    }

    function dialogMarkup(title, content) {
      return '<div class="team-dialog-heading"><h1 id="team-dialog-title">' + esc(title) + '</h1>' +
        '<button type="button" class="btn ghost" data-dialog-close>Close</button></div>' + content +
        '<p class="team-status" data-dialog-status role="status" aria-live="polite"></p>';
    }

    function showDialog(title, content, trigger) {
      dialog.innerHTML = dialogMarkup(title, content);
      if (!dialog.open) {
        restoreFocus = trigger;
        dialog.showModal();
      } else {
        dialog.querySelector("[autofocus], [data-dialog-close]")?.focus();
      }
    }

    function dialogMessage(text, error) {
      const target = dialog.querySelector("[data-dialog-status]");
      if (target) message(text, error, target);
    }

    function setDialogBusy(busy) {
      dialogBusy = busy;
      dialog.toggleAttribute("aria-busy", busy);
      dialog.querySelectorAll("[data-dialog-close]").forEach(button => { button.disabled = busy; });
    }

    dialog.addEventListener("cancel", event => {
      if (dialogBusy) event.preventDefault();
    });
    dialog.addEventListener("click", event => {
      if (event.target.closest("[data-dialog-close]") && !dialogBusy) dialog.close();
    });
    dialog.addEventListener("close", () => {
      dialog.replaceChildren();
      if (controller.signal.aborted) return;
      const target = restoreFocus?.isConnected ? restoreFocus : panel.querySelector('[aria-current="page"]');
      target?.focus();
      restoreFocus = null;
    });

    let fieldSequence = 0;
    function field(label, control) {
      const id = "mesh-team-field-" + (++fieldSequence);
      const tagEnd = control.indexOf(">");
      const namedControl = control.slice(0, tagEnd) + ' aria-labelledby="' + id + '"' + control.slice(tagEnd);
      return '<label class="set-row team-field"><span id="' + id + '">' + label + "</span>" + namedControl + "</label>";
    }

    function showInviteReceipt(receipt, email, send) {
      const link = privateLink(receipt.invite_url);
      showDialog("Invitation created",
        '<p>Share this private link with the intended recipient. They can use it to join with the Mesh CLI.</p>' +
        (link ? field("Private invitation link", '<input data-invite-link readonly value="' + esc(link) + '">') : "") +
        '<div class="team-actions">' + (link ? '<button type="button" class="btn" data-copy>Copy link</button>' : "") +
        (link && email ? '<a class="btn ghost" href="' + esc(draftLink(email, link, receipt.join)) + '">Open email draft</a>' : "") +
        (state.emailAvailable && email && receipt.invite ? '<button type="button" class="btn ghost" data-send>Send email</button>' : "") +
        "</div>");
      const copy = dialog.querySelector("[data-copy]");
      copy?.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(link);
          dialogMessage("Link copied.");
        } catch (_) {
          const input = dialog.querySelector("[data-invite-link]");
          input?.focus();
          input?.select();
          dialogMessage("Copy the selected link to share it.");
        }
      });
      const sendButton = dialog.querySelector("[data-send]");
      async function sendEmail() {
        if (!sendButton || dialogBusy) return;
        sendButton.disabled = true;
        setDialogBusy(true);
        dialogMessage("Sending invitation…");
        try {
          const outcome = await api("/v1/invite/email", "POST", { invite: receipt.invite });
          if (outcome?.status === "accepted") {
            dialogMessage("The mail server accepted the invitation for " + email + ".");
          } else {
            dialogMessage(outcome?.message || "Could not confirm delivery. Share the private link with the recipient.", true);
          }
          sendButton.remove();
        } catch (error) {
          dialogMessage(failure(error, "Could not confirm delivery. You can still share the private link."), true);
          sendButton.disabled = false;
        } finally {
          setDialogBusy(false);
        }
      }
      sendButton?.addEventListener("click", sendEmail);
      if (send) sendEmail();
    }

    function openInvite(trigger) {
      if (!admin() || add.disabled) return;
      showDialog("Add member", '<form data-invite-form><div class="team-fields">' +
        field("Name", '<input name="user" autocomplete="name" required autofocus placeholder="Alex Smith">') +
        field("Email (optional)", '<input type="email" name="email" autocomplete="email" placeholder="alex@example.com">') +
        field("Role", '<select name="role">' + roles().map(role => option(role, "member", roleLabels[role])).join("") + '</select>') +
        field("Vault scope", '<select name="scope" required>' + option("", "", "Choose a vault scope") +
          scopes().map(scope => option(scope, scopes().length === 1 ? scope : "", scopeLabel(scope))).join("") + '</select>') +
        '</div><p class="team-help">' + (state.emailAvailable ? "Enter an email to send the invitation directly." :
          "Enter an email to open a draft after creating the link.") + '</p>' +
        '<div class="team-actions"><button type="submit" class="btn' + (state.emailAvailable ? ' ghost' : '') +
        '" value="link">Create link</button>' +
        (state.emailAvailable ? '<button type="submit" class="btn" value="email">Send invitation</button>' : "") + "</div></form>", trigger);
      const form = dialog.querySelector("form");
      form.addEventListener("submit", async event => {
        event.preventDefault();
        if (dialogBusy) return;
        const data = new FormData(form);
        const user = data.get("user").trim();
        const email = data.get("email").trim();
        const send = event.submitter?.value === "email";
        if (!user || (send && !email)) {
          form.elements.namedItem(!user ? "user" : "email").focus();
          dialogMessage(!user ? "Enter the member’s name." : "Enter an email address to send the invitation.", true);
          return;
        }
        const body = { user, email, role: data.get("role"), scope: data.get("scope") };
        const submitButtons = form.querySelectorAll('button[type="submit"]');
        submitButtons.forEach(button => { button.disabled = true; });
        setDialogBusy(true);
        dialogMessage("Creating invitation…");
        let receipt;
        try {
          receipt = await api("/v1/invite", "POST", body);
        } catch (error) {
          dialogMessage(failure(error, "Could not confirm creation. Check pending invitations before creating another link."), true);
          loadInvites();
        } finally {
          setDialogBusy(false);
          submitButtons.forEach(button => { button.disabled = false; });
        }
        if (receipt && !controller.signal.aborted) {
          showInviteReceipt(receipt, email, send);
          loadInvites();
        }
      });
    }

    async function write(button, path, method, body, success, refresh, inDialog = false) {
      if (!button || button.disabled || dialogBusy) return;
      button.disabled = true;
      if (inDialog) setDialogBusy(true);
      const show = inDialog ? dialogMessage : message;
      show("Saving…");
      let saved = false;
      try {
        await api(path, method, body);
        saved = true;
        if (inDialog) dialog.close();
        message(success);
      } catch (error) {
        const details = failure(error, "Could not confirm the change. Refresh the list before trying again.");
        show(error.status === 409 && path === "/team/scopes" ?
          details + " Close this dialog and refresh permissions before retrying." : details, true);
      } finally {
        if (inDialog) setDialogBusy(false);
        button.disabled = false;
      }
      if (!controller.signal.aborted && (saved || !inDialog)) await refresh();
    }

    function openMember(member, trigger) {
      if (!member || !canManage(member)) return;
      const access = [
        ["role", "Role", member.role, roles(), role => roleLabels[role] || role, canChangeRole(member)],
        ["scope", "Vault scope", memberScope(member), scopes(), scopeLabel, canChangeScope(member)],
      ];
      const forms = access.filter(row => row[5]).map(([key, label, original, available, describe]) => {
        const choices = available.includes(original) ? available : [original, ...available];
        return '<form class="team-edit" data-edit-member="' + key + '">' +
          field(label, '<select required>' + choices.map(value => option(value, original, describe(value))).join("") + '</select>') +
          '<button type="submit" class="btn ghost" disabled>Save ' + key + '</button></form>';
      }).join("");
      showDialog("Manage " + memberName(member),
        '<p>' + esc(member.email || "No email linked") + ' · ' + esc(roleLabels[member.role] || member.role) +
        ' · ' + esc(scopeLabel(memberScope(member))) + '</p>' + forms +
        (canRemove(member) ? '<div class="team-remove"><button type="button" class="btn ghost" data-remove-member>Remove member</button></div>' : ""), trigger);
      dialog.querySelectorAll("[data-edit-member]").forEach(form => {
        const select = form.querySelector("select");
        const button = form.querySelector("button");
        const key = form.dataset.editMember;
        const original = select.value;
        const available = key === "role" ? roles() : scopes();
        const changed = () => available.includes(select.value) && select.value !== original;
        select.addEventListener("change", () => { button.disabled = !changed(); });
        form.addEventListener("submit", event => {
          event.preventDefault();
          if (!changed()) return;
          write(button, key === "role" ? "/team/role" : "/team/member-scope", "POST",
            { id: member.id, [key]: select.value }, key === "role" ? "Role updated." : "Vault scope updated.", loadMembers, true);
        });
      });
      dialog.querySelector("[data-remove-member]")?.addEventListener("click", event => {
        if (!confirm("Remove " + memberName(member) + " from this vault? This revokes their existing Mesh access.")) return;
        write(event.currentTarget, "/team/members", "DELETE", { id: member.id }, "Member removed.", loadMembers, true);
      });
    }

    function revokeInvite(invite, trigger) {
      if (!invite?.can_revoke || !confirm("Revoke the pending invitation for " + memberName(invite) + "? The recipient will no longer be able to use its link.")) return;
      write(trigger, "/v1/invite/revoke", "POST", { id: invite.id }, "Invitation revoked.", loadInvites);
    }

    function readScopes(name) {
      return Array.from(new Set(state.grants.filter(grant => grant.grantee === name && grant.scope !== name &&
        grant.perms === "r" && state.scopes.includes(grant.scope)).map(grant => grant.scope)));
    }

    function renderScopes() {
      scopeList.innerHTML = '<ul class="team-list">' + state.scopes.map(scope => {
        const builtIn = scope === "dev";
        const reads = readScopes(scope);
        const details = builtIn ? "Built-in scope" : reads.length ? "Also reads " + reads.map(scopeLabel).join(", ") : "Reads notes in this scope";
        const edit = builtIn ? "" : '<button type="button" class="btn ghost" data-action="edit-scope" data-name="' +
          esc(scope) + '" aria-label="' + esc("Configure " + scopeLabel(scope)) + '">Configure</button>';
        return '<li class="team-row team-rule-row"><div class="team-identity"><strong>' + esc(scopeLabel(scope)) +
          '</strong><span class="team-email">' + esc(details) + '</span></div>' + edit + '</li>';
      }).join("") + "</ul>";

      // Show existing cross-scope grants outside the named-scope read editor.
      const other = state.grants.filter(grant => grant.scope !== grant.grantee &&
        (grant.perms !== "r" || !state.scopes.includes(grant.grantee) ||
         !state.scopes.includes(grant.scope) || grant.grantee === "dev"));
      if (!other.length) return;
      scopeList.insertAdjacentHTML("beforeend", '<h3>Other scope grants</h3><ul class="team-list">' + other.map(grant => {
        const name = scopeLabel(grant.grantee) + " to " + scopeLabel(grant.scope);
        const remove = owner() || (grant.scope !== "dev" && grant.perms !== "rw");
        return '<li class="team-row team-rule-row"><div class="team-identity"><strong>' + esc(name) +
          '</strong><span class="team-email">' + esc(accessLabels[grant.perms] || grant.perms) + '</span></div>' +
          (remove ? identified("revoke-grant", grant.id, "Revoke grant", name) : "") + "</li>";
      }).join("") + "</ul>");
    }

    function renderFolders() {
      const folderRules = state.acls.filter(rule => typeof rule.path_prefix === "string" && !rule.path_prefix.startsWith("scope:"));
      folderList.innerHTML = folderRules.length ? '<ul class="team-list">' + folderRules.map(rule => {
        const path = rule.path_prefix === "[redacted]" ? "Restricted folder" : rule.path_prefix || "Vault root";
        const principal = rule.principal_type === "group" ? "Scope or group " + rule.principal :
          rule.principal_type === "role" ? "Role " + (roleLabels[rule.principal] || rule.principal) : "Member " + rule.principal;
        return '<li class="team-row team-rule-row"><div class="team-identity"><strong>' + esc(path) +
          '</strong><span class="team-email">' + esc(principal) + ' · ' + esc(accessLabels[rule.perms] || rule.perms) + '</span></div>' +
          identified("remove-folder", rule.id, "Remove rule", "from " + path) + "</li>";
      }).join("") + "</ul>" : sectionMessage("No folder rules. Role and vault scope determine access.");
    }

    let permissionRefresh = 0;
    async function loadPermissions() {
      if (!admin()) return;
      const refresh = ++permissionRefresh;
      addScope.disabled = true;
      addFolder.disabled = true;
      [scopeList, folderList].forEach(list => {
        list.setAttribute("aria-busy", "true");
        list.innerHTML = sectionMessage("Loading permissions…");
      });
      const [scopeResult, folderResult] = await Promise.allSettled([api("/team/scopes"), api("/team/acls")]);
      if (refresh !== permissionRefresh || controller.signal.aborted || !admin()) return;
      if (scopeResult.status === "fulfilled") {
        state.scopes = scopeResult.value.scopes || [];
        state.grants = scopeResult.value.grants || [];
        updateMemberActions();
        renderScopes();
      } else {
        scopeList.innerHTML = sectionMessage(failure(scopeResult.reason, "Could not load vault scopes."));
      }
      if (folderResult.status === "fulfilled") {
        state.acls = folderResult.value.acls || [];
        renderFolders();
      } else {
        state.acls = [];
        folderList.innerHTML = sectionMessage(failure(folderResult.reason, "Could not load folder permissions."));
      }
      state.scopeReady = scopeResult.status === "fulfilled" && folderResult.status === "fulfilled";
      addScope.disabled = !state.scopeReady;
      addFolder.disabled = !state.scopeReady;
      scopeList.querySelectorAll('[data-action="edit-scope"]').forEach(button => { button.disabled = !state.scopeReady; });
      [scopeList, folderList].forEach(list => list.removeAttribute("aria-busy"));
    }

    function scopeFolderChoices(name) {
      const paths = Array.from(new Set(state.acls.map(rule => rule.path_prefix).filter(path =>
        typeof path === "string" && path && path !== "[redacted]" && !path.startsWith("scope:"))));
      return paths.sort().map(path => {
        const rules = state.acls.filter(rule => rule.path_prefix === path && rule.principal_type === "group" && rule.principal === name);
        const current = rules.some(rule => rule.perms === "rw") ? "rw" : rules.some(rule => rule.perms === "r") ? "r" : "";
        return { path, current };
      });
    }

    function openScope(name, trigger) {
      if (!admin() || !state.scopeReady || name === "dev") return;
      const create = !name;
      const previousReads = create ? [] : readScopes(name);
      const assignedFolders = scopeFolderChoices(name);
      const choices = state.scopes.filter(scope => scope !== name).map(scope =>
        '<label class="team-checkbox"><input type="checkbox" value="' + esc(scope) + '"' +
        (previousReads.includes(scope) ? " checked" : "") + (scope === "dev" && !owner() ? " disabled" : "") +
        '><span>' + esc(scopeLabel(scope)) + '</span></label>').join("");
      const folders = assignedFolders.map(({ path, current }, index) => field(esc(path), '<select data-folder-index="' + index + '">' +
        option("", current, "No direct rule") + option("r", current, "Read") + option("rw", current, "Read and write") + '</select>')).join("");
      showDialog(create ? "Add vault scope" : "Configure " + scopeLabel(name),
        '<form data-scope-form>' +
        (create ? field("Scope name", '<input name="name" required autofocus autocomplete="off" spellcheck="false" placeholder="marketing">') : "") +
        '<fieldset class="team-fieldset"><legend>Read notes in other scopes</legend><p class="team-help">Members can read notes in their own scope. Select any additional scopes this group should read.</p>' +
        (choices || sectionMessage("No other vault scopes.")) + '</fieldset>' +
        '<fieldset class="team-fieldset"><legend>Folder permissions</legend><p class="team-help">Set direct access for this scope in folders already governed by rules.</p>' +
        (folders || sectionMessage("No governed folders are visible. Add a rule in Folder permissions.")) + '</fieldset>' +
        '<div class="team-actions"><button type="submit" class="btn">' + (create ? "Create scope" : "Save access") + '</button></div></form>' +
        (!create ? '<div class="team-remove"><button type="button" class="btn ghost" data-delete-scope>Remove scope</button></div>' : ""), trigger);
      const form = dialog.querySelector("form");
      form.addEventListener("submit", event => {
        event.preventDefault();
        const scope = create ? form.elements.namedItem("name").value.trim() : name;
        if (!scope || scope === "dev" || (create && state.scopes.includes(scope))) {
          dialogMessage("Choose a new scope name.", true);
          return;
        }
        const read_scopes = Array.from(form.querySelectorAll('input[type="checkbox"]:checked'), checkbox => checkbox.value);
        const folder_permissions = Array.from(form.querySelectorAll("select[data-folder-index]")).flatMap(select => {
          const item = assignedFolders[Number(select.dataset.folderIndex)];
          return select.value === item.current ? [] : [{ path_prefix: item.path, perms: select.value, expected_perms: item.current }];
        });
        write(event.submitter, "/team/scopes", "POST",
          { name: scope, create, read_scopes, expected_read_scopes: previousReads, folder_permissions },
          create ? "Vault scope created." : "Vault scope access saved.", loadPermissions, true);
      });
      dialog.querySelector("[data-delete-scope]")?.addEventListener("click", event => {
        if (!confirm("Remove " + name + "? Members could lose access to notes in this scope.")) return;
        write(event.currentTarget, "/team/scopes/delete", "POST", { name }, "Vault scope removed.", loadPermissions, true);
      });
    }

    function openFolder(trigger) {
      if (!admin() || !state.scopeReady) return;
      showDialog("Add folder rule", '<form data-folder-form><div class="team-fields">' +
        field("Folder path", '<input name="path" required autofocus autocomplete="off" spellcheck="false" placeholder="projects/research">') +
        field("Who gets access", '<select name="type"><option value="group">Vault scope</option><option value="role">Role</option><option value="user">Member</option></select>') +
        field("Grant access to", '<select name="principal" required></select>') +
        field("Permission", '<select name="perms"><option value="r">Read</option><option value="rw">Read and write</option></select>') +
        '</div><p class="team-help">Adding a folder rule can change access for other members. Folder rules also apply to subfolders.</p>' +
        '<div class="team-actions"><button type="submit" class="btn">Add rule</button></div></form>', trigger);
      const form = dialog.querySelector("form");
      const type = form.elements.namedItem("type");
      const principal = form.elements.namedItem("principal");
      function principals() {
        const choices = {
          group: state.scopes.map(scope => [scope, scopeLabel(scope)]),
          role: Object.entries(roleLabels).map(([value, label]) => [value, label]),
          user: Array.from(new Set(state.members.map(member => member.user).filter(Boolean))).sort().map(user => [user, user]),
        };
        principal.innerHTML = option("", "", "Choose who gets access") +
          choices[type.value].map(([value, name]) => option(value, "", name)).join("");
      }
      type.addEventListener("change", principals);
      principals();
      form.addEventListener("submit", event => {
        event.preventDefault();
        const values = new FormData(form);
        const path = values.get("path").trim();
        if (!path || path.startsWith("scope:") || path === "[redacted]") {
          dialogMessage("Enter a folder path relative to the vault.", true);
          return;
        }
        write(event.submitter, "/team/acls", "POST",
          { path_prefix: path, principal_type: type.value, principal: principal.value, perms: values.get("perms") },
          "Folder rule saved.", loadPermissions, true);
      });
    }

    function removeRule(id, trigger, isGrant) {
      if (!Number.isSafeInteger(id) || id <= 0 || !admin()) return;
      const question = isGrant ? "Revoke this scope grant?" : "Remove this folder rule? Access for this folder may change.";
      if (!confirm(question)) return;
      write(trigger, "/team/acls/delete", "POST", { id }, isGrant ? "Scope grant revoked." : "Folder rule removed.", loadPermissions);
    }

    panel.addEventListener("click", event => {
      const view = event.target.closest(".team-nav [data-view]");
      if (view) {
        selectView(view.dataset.view);
        return;
      }
      const button = event.target.closest("button[data-action]");
      if (!button || button.disabled) return;
      const id = Number(button.dataset.id);
      switch (button.dataset.action) {
        case "add-member": openInvite(button); break;
        case "refresh-members": loadMembers(); break;
        case "manage-member": openMember(state.members.find(member => member.id === id), button); break;
        case "refresh-invites": loadInvites(); break;
        case "revoke-invite": revokeInvite(state.invites.find(invite => invite.id === id), button); break;
        case "refresh-permissions": loadPermissions(); break;
        case "add-scope": openScope("", button); break;
        case "edit-scope": openScope(button.dataset.name, button); break;
        case "add-folder": openFolder(button); break;
        case "revoke-grant": removeRule(id, button, true); break;
        case "remove-folder": removeRule(id, button, false); break;
      }
    });
    loadMembers();
  };
})();
