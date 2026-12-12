/**
 * WorldSandbox V3 — Pure API & SSE Client (Zone A)
 * Zero hardcoded sandbox IDs, zero domain assumptions.
 */

export class SandboxApiClient {
  constructor(baseUrl = "") {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this._eventSource = null;
  }

  _buildUrl(path, params = null) {
    const url = new URL(`${this.baseUrl}${path}`, window.location.origin);
    if (params && typeof params === "object") {
      for (const [key, val] of Object.entries(params)) {
        if (val === undefined || val === null || val === "") continue;
        url.searchParams.set(key, String(val));
      }
    }
    return url.pathname + url.search;
  }

  async _request(method, path, { params = null, body = null, signal = null, isFormData = false } = {}) {
    const url = this._buildUrl(path, params);
    const headers = { Accept: "application/json" };
    const init = { method, headers };
    if (signal) init.signal = signal;

    if (body !== null && body !== undefined) {
      if (isFormData) {
        init.body = body;
      } else {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(body);
      }
    }

    const resp = await fetch(url, init);
    const text = await resp.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = { raw: text };
      }
    }

    if (!resp.ok) {
      const detail =
        (parsed && (parsed.detail || parsed.error || parsed.message)) ||
        `${resp.status} ${resp.statusText}`;
      const err = new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
      err.status = resp.status;
      err.payload = parsed;
      throw err;
    }

    return parsed;
  }

  /* ==================== SANDBOX LIFECYCLE ==================== */

  async listSandboxes() {
    const data = await this._request("GET", "/api/sandboxes");
    if (Array.isArray(data)) {
      return { sandboxes: data, active_id: data[0]?.sandbox_id || data[0]?.id || null };
    }
    const items = Array.isArray(data?.sandboxes) ? data.sandboxes : [];
    const normalized = items.map((s) => ({
      ...s,
      id: s.id || s.sandbox_id,
      sandbox_id: s.sandbox_id || s.id,
      title: s.title || s.name || s.sandbox_id || s.id,
    }));
    const activeId = data?.active_id || normalized[0]?.id || null;
    return { sandboxes: normalized, active_id: activeId };
  }

  async createSandbox(payload) {
    return this._request("POST", "/api/sandboxes", { body: payload });
  }

  async getSnapshot(sandboxId, signal = null) {
    return this._request("GET", `/api/sandboxes/${encodeURIComponent(sandboxId)}/snapshot`, { signal });
  }

  async getRegistries(sandboxId, signal = null) {
    try {
      const data = await this._request("GET", `/api/sandboxes/${encodeURIComponent(sandboxId)}/registries`, { signal });
      return data?.registries || data || {};
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      try {
        const snap = await this.getSnapshot(sandboxId, signal);
        return snap?.registries || {};
      } catch {
        return {};
      }
    }
  }

  /* ==================== ORTHOGONAL VIEWS (API-3 ~ API-6) ==================== */

  async getSceneView(sandboxId, params = {}, signal = null) {
    return this._request("GET", `/api/sandboxes/${encodeURIComponent(sandboxId)}/view/scene`, {
      params,
      signal,
    });
  }

  async getDiffView(sandboxId, params = {}, signal = null) {
    return this._request("GET", `/api/sandboxes/${encodeURIComponent(sandboxId)}/view/diff`, {
      params,
      signal,
    });
  }

  async getMultiverseView(sandboxId, params = {}, signal = null) {
    return this._request("GET", `/api/sandboxes/${encodeURIComponent(sandboxId)}/view/multiverse`, {
      params,
      signal,
    });
  }

  async getSliceView(sandboxId, params = {}, signal = null) {
    return this._request("GET", `/api/sandboxes/${encodeURIComponent(sandboxId)}/view/slice`, {
      params,
      signal,
    });
  }

  async unfoldFractal(sandboxId, params = {}, signal = null) {
    return this._request("GET", `/api/sandboxes/${encodeURIComponent(sandboxId)}/view/fractal/unfold`, {
      params,
      signal,
    });
  }

  async getEntityView(sandboxId, entityId, params = {}, signal = null) {
    return this._request(
      "GET",
      `/api/sandboxes/${encodeURIComponent(sandboxId)}/view/entity/${encodeURIComponent(entityId)}`,
      { params, signal }
    );
  }

  async getFactionsView(sandboxId, params = {}, signal = null) {
    return this._request("GET", `/api/sandboxes/${encodeURIComponent(sandboxId)}/view/factions`, {
      params,
      signal,
    });
  }

  /* ==================== PLUGINS & ASSETS (API-7) ==================== */

  async listPlugins(sandboxId, signal = null) {
    try {
      const data = await this._request("GET", `/api/sandboxes/${encodeURIComponent(sandboxId)}/plugins`, { signal });
      if (Array.isArray(data)) return { mounted: data, available: [] };
      return {
        mounted: Array.isArray(data?.mounted)
          ? data.mounted
          : Array.isArray(data?.plugins)
          ? data.plugins
          : [],
        available: Array.isArray(data?.available) ? data.available : [],
      };
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      return { mounted: [], available: [] };
    }
  }

  async mountPlugin(sandboxId, pluginId, config = {}) {
    try {
      return await this._request("POST", `/api/sandboxes/${encodeURIComponent(sandboxId)}/plugins/mount`, {
        body: { plugin_id: pluginId, config },
      });
    } catch (err) {
      if (err.status === 404 || err.status === 405) {
        return this.commitCommands(sandboxId, [
          { command_type: "mount_plugin", payload: { plugin_id: pluginId, config } },
        ]);
      }
      throw err;
    }
  }

  async unmountPlugin(sandboxId, pluginId) {
    try {
      return await this._request("POST", `/api/sandboxes/${encodeURIComponent(sandboxId)}/plugins/unmount`, {
        body: { plugin_id: pluginId },
      });
    } catch (err) {
      if (err.status === 404 || err.status === 405) {
        return this.commitCommands(sandboxId, [
          { command_type: "unmount_plugin", payload: { plugin_id: pluginId } },
        ]);
      }
      throw err;
    }
  }

  async uploadAsset(sandboxId, file) {
    const form = new FormData();
    form.append("file", file, file.name);
    return this._request("POST", `/api/sandboxes/${encodeURIComponent(sandboxId)}/assets`, {
      body: form,
      isFormData: true,
    });
  }

  /* ==================== WRITE GATEWAY & PORTABLE I/O (API-2) ==================== */

  async commitCommands(sandboxId, commands, { forceExempt = false, exemptionProofs = [] } = {}) {
    return this._request("POST", `/api/sandboxes/${encodeURIComponent(sandboxId)}/commands`, {
      body: {
        commands,
        force_exempt: forceExempt,
        exemption_proofs: exemptionProofs,
      },
    });
  }

  async rehearseCommands(sandboxId, commands) {
    return this._request("POST", `/api/sandboxes/${encodeURIComponent(sandboxId)}/rehearse`, {
      body: { commands },
    });
  }

  async getScenes(sandboxId, params = {}) {
    return this._request("GET", `/api/sandboxes/${encodeURIComponent(sandboxId)}/scenes`, { params });
  }

  async getEventDetail(sandboxId, eventId, params = {}) {
    return this._request("GET", `/api/sandboxes/${encodeURIComponent(sandboxId)}/events/${encodeURIComponent(eventId)}`, { params });
  }

  async exportSandbox(sandboxId) {
    return this._request("GET", `/api/sandboxes/${encodeURIComponent(sandboxId)}/export`);
  }

  async importSandbox(portablePayload) {
    return this._request("POST", "/api/sandboxes/import", { body: portablePayload });
  }

  /* ==================== WRITER BRAIN (API-8) ==================== */

  async compileWritingBrief(sandboxId, payload) {
    return this._request("POST", `/api/sandboxes/${encodeURIComponent(sandboxId)}/writer/brief`, {
      body: payload,
    });
  }

  async checkFeasibility(sandboxId, payload) {
    return this._request("POST", `/api/sandboxes/${encodeURIComponent(sandboxId)}/writer/feasibility`, {
      body: payload,
    });
  }

  /* ==================== SSE STREAM (API-9) ==================== */

  connectEvents(sandboxId, { onEvent, onStatus } = {}) {
    this.disconnectEvents();
    if (!sandboxId || typeof EventSource === "undefined") {
      onStatus?.(false);
      return;
    }

    const url = this._buildUrl("/api/events", { sandbox_id: sandboxId });
    const es = new EventSource(url);
    this._eventSource = es;

    es.onopen = () => {
      onStatus?.(true);
    };

    es.onerror = () => {
      onStatus?.(false);
    };

    const handlePayload = (eventName, raw) => {
      let data = raw;
      if (typeof raw === "string" && raw.trim()) {
        try {
          data = JSON.parse(raw);
        } catch {
          data = { raw };
        }
      }
      onEvent?.({ type: eventName, data });
    };

    es.onmessage = (evt) => handlePayload("message", evt.data);
    for (const evtType of ["commit", "sandbox_created", "plugin_changed", "heartbeat"]) {
      es.addEventListener(evtType, (evt) => handlePayload(evtType, evt.data));
    }
  }

  disconnectEvents() {
    if (this._eventSource) {
      try {
        this._eventSource.close();
      } catch {
        /* ignore close errors */
      }
      this._eventSource = null;
    }
  }
}
