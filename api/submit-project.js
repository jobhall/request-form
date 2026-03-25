// api/submit-project.js
// Receives project data from both the HTML form AND Slack Workflow webhooks,
// then writes a new row to the Notion Projects database via the Anthropic API + Notion MCP.

export default async function handler(req, res) {
  // CORS — allow the form on the same domain and Slack
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Slack-Signature");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  const NOTION_DATA_SOURCE_ID = "c36ffe6b-116b-46e3-ba5e-0fc3ec33734d";

  if (!ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: "ANTHROPIC_API_KEY not configured" });
  }

  let body = req.body;

  // ── Slack Workflow sends form data as JSON payload ────────────────────────
  // Slack Workflow Builder webhook step sends: { "fields": { ... } }
  // We normalise it to the same shape as the HTML form POST.
  if (body?.fields) {
    const f = body.fields;
    body = {
      projectName:    f["Project Name"]      || f.project_name    || "",
      description:    f["Description"]       || f.description     || "",
      stakeholders:   f["Stakeholders"]      || f.stakeholders    || "",
      timeline:       f["Timeline"]          || f.timeline        || "",
      budget:         f["Budget"]            || f.budget          || "",
      requestDate:    f["Request Date"]      || f.request_date    || "",
      dueDate:        f["Due Date"]          || f.due_date        || "",
      supportingDocs: f["Supporting Docs"]   || f.supporting_docs || "",
      notes:          f["Notes"]             || f.notes           || "",
    };
  }

  const {
    projectName, description, stakeholders,
    timeline, budget, requestDate, dueDate,
    supportingDocs, notes,
  } = body;

  if (!projectName || !description) {
    return res.status(400).json({ error: "projectName and description are required" });
  }

  // Build the properties object for Notion
  const properties = {
    "Project Name": projectName,
    "Description":  description,
  };
  if (stakeholders)   properties["Stakeholders"]           = stakeholders;
  if (timeline)       properties["Timeline"]               = timeline;
  if (budget)         properties["Budget"]                 = budget;
  if (notes)          properties["Notes"]                  = notes;
  if (supportingDocs) properties["Supporting Docs & Assets"] = supportingDocs;
  if (requestDate) {
    properties["date:Request Date:start"]       = requestDate;
    properties["date:Request Date:is_datetime"] = 0;
  }
  if (dueDate) {
    properties["date:Due Date:start"]       = dueDate;
    properties["date:Due Date:is_datetime"] = 0;
  }

  const prompt = `
You are a Notion assistant. Create a new page in the Notion database with data_source_id "${NOTION_DATA_SOURCE_ID}".
Use the notion-create-pages tool with these exact properties:
${JSON.stringify(properties, null, 2)}
Respond ONLY with a valid JSON object (no markdown, no preamble):
{"success": true, "page_url": "<created page url>"}
Or on failure:
{"success": false, "error": "<reason>"}
`.trim();

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type":  "application/json",
        "x-api-key":     ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-20250514",
        max_tokens: 1000,
        mcp_servers: [{ type: "url", url: "https://mcp.notion.com/mcp", name: "notion" }],
        messages: [{ role: "user", content: prompt }],
      }),
    });

    const data = await response.json();
    const textBlock = data.content?.find(b => b.type === "text");
    const raw = textBlock?.text || "";

    let result;
    try {
      const match = raw.match(/\{[\s\S]*\}/);
      result = match ? JSON.parse(match[0]) : null;
    } catch { result = null; }

    if (result?.success) {
      return res.status(200).json({ success: true, page_url: result.page_url });
    } else {
      throw new Error(result?.error || "Unexpected response from Anthropic");
    }
  } catch (err) {
    console.error("submit-project error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
}
