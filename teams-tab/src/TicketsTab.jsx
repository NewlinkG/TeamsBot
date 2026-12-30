import { useEffect, useState } from "react";
import { app, tasks, authentication } from "@microsoft/teams-js";
import axios from "axios";

// Token SSO de Teams; el servidor saca la identidad de aquí, no de la petición.
async function api() {
  const token = await authentication.getAuthToken();
  return axios.create({ headers: { Authorization: `Bearer ${token}` } });
}

export default function TicketsTab() {
  const [email, setEmail] = useState(null);
  const [tickets, setTickets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [theme, setTheme] = useState("default");
  const [filterState, setFilterState] = useState("active");

  const stateIcons = {
    new: "🆕",
    open: "🛠",
    "pending close": "🕓",
    "pending reminder": "📅",
    closed: "✅",
    removed: "🗑"
  };

  const isActiveState = (state) =>
    ["new", "open", "pending close", "pending reminder"].includes(state?.toLowerCase());

  useEffect(() => {
    app.initialize().then(() => {
      app.getContext().then(async (context) => {
        setEmail(context.user?.userPrincipalName || "");
        setTheme(context.app?.theme || "default");
        await refreshTickets();
      });

      app.registerOnThemeChangeHandler((newTheme) => {
        setTheme(newTheme);
      });
    });
  }, [filterState]);

  async function refreshTickets() {
    setLoading(true);
    setError(null);
    try {
      const openOnly = filterState === "active";
      const res = await (await api()).get(`/api/tickets?openOnly=${openOnly}`);
      setTickets(res.data || []);
    } catch (err) {
      console.error("❌ Could not load tickets:", err);
      setError("No se pudo cargar tus tickets. Cierra y vuelve a abrir la pestaña.");
    } finally {
      setLoading(false);
    }
  }


  function openCommentModal(ticketId, isClose = false) {
    const taskInfo = {
      title: isClose ? "Close Ticket" : "Add Comment",
      height: 350,
      width: 400,
      url: `${window.location.origin}/api/tabs/#/comment?ticketId=${ticketId}&isClose=${isClose}`
    };

    tasks.startTask(taskInfo, async (rawResult) => {
      console.log("📤 Raw dialog result:", rawResult);
      console.log("🧪 Type check:", typeof rawResult, Array.isArray(rawResult));

      let result;
      try {
        if (typeof rawResult === "string") {
          try {
            result = JSON.parse(rawResult);
          } catch (e) {
            console.error("❌ Could not parse rawResult:", rawResult);
            return;
          }
        } else {
          result = rawResult;
        }
        console.log("✅ Parsed dialog result:", result);
      } catch (e) {
        console.error("❌ Failed to parse result:", e);
        return;
      }

      if (result?.ticketId) {
        const { ticketId, comment, isClose } = result;
        const endpoint = isClose
          ? `/api/tickets/${ticketId}/close`
          : `/api/tickets/${ticketId}/comment`;

        try {
          await (await api()).post(endpoint, {
            comment: comment?.trim() || ""
          });
          alert(`✅ Ticket ${isClose ? "closed" : "updated"}.`);
          refreshTickets();
        } catch (err) {
          alert(`❌ Error while ${isClose ? "closing" : "updating"} the ticket.`);
          console.error(err);
        }
      } else {
        console.warn("⚠️ Result missing ticketId:", result);
      }
    });
  }

  if (loading) return <p>Loading...</p>;
  if (error) return <p style={{ padding: "1rem", fontFamily: "Segoe UI" }}>{error}</p>;

  return (
    <div className={`tab-container ${theme}`} style={{ padding: "1rem", fontFamily: "Segoe UI" }}>
      <h2>🎫 My Tickets</h2>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "1rem" }}>
        <div>
          <label>Filter: </label>
          <select value={filterState} onChange={(e) => setFilterState(e.target.value)}>
            <option value="active">🛠 Active</option>
            <option value="closed">✅ Closed</option>
            <option value="all">📋 All</option>
          </select>
        </div>
      </div>
      {tickets.length === 0 ? (
        <p>No tickets found for {email}.</p>
      ) : (
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th>ID</th>
              <th>Title</th>
              <th>Status</th>
              <th>Owner</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {tickets
              .filter((t) => {
                const state = t.state?.toLowerCase();
                if (filterState === "active") return isActiveState(state);
                if (filterState === "closed") return ["closed", "removed"].includes(state);
                return true;
              })
              .map((t) => (
                <tr key={t.id} style={{ opacity: t.state?.toLowerCase() === "closed" ? 0.5 : 1 }}>
                  <td>{t.id}</td>
                  <td>{t.title}</td>
                  <td>
                    <span style={{ whiteSpace: "nowrap", position: "relative", display: "inline-block" }}>
                      {stateIcons[t.state?.toLowerCase()] || ""}
                      <span
                        style={{
                          visibility: "hidden",
                          backgroundColor: "#333",
                          color: "#fff",
                          textAlign: "center",
                          borderRadius: "4px",
                          padding: "4px 8px",
                          position: "absolute",
                          zIndex: 1,
                          bottom: "125%",
                          left: "50%",
                          transform: "translateX(-50%)",
                          whiteSpace: "nowrap",
                          fontSize: "12px"
                        }}
                        className="hover-tooltip"
                      >
                        {t.state?.charAt(0).toUpperCase() + t.state?.slice(1)}
                      </span>
                    </span>
                  </td>
                  <td>{t.owner ? `${t.owner.firstname} ${t.owner.lastname || ""}` : "—"}</td>
                  <td>
                    <a href={`https://helpdesk.newlink-group.com/#ticket/zoom/${t.id}`} target="_blank" rel="noreferrer">🔗</a>&nbsp;
                    <button onClick={() => openCommentModal(t.id, false)}>✏️</button>&nbsp;
                    {t.state?.toLowerCase() !== "closed" && (
                      <button onClick={() => openCommentModal(t.id, true)}>✅</button>
                    )}
                  </td>
                </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
