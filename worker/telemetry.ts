/**
 * Activity Telemetry & Admin Analytics
 *
 * Writes authenticated viewer interactions and server-side audit events into
 * Cloudflare D1 `activity_log` and exposes aggregated metrics to admins.
 */

export interface ActivityLogInput {
  userEmail: string;
  userName?: string;
  userRole?: string;
  eventType: string;
  targetType?: string;
  targetId?: string;
  targetLabel?: string;
  metadata?: Record<string, unknown>;
  path?: string;
  country?: string;
  userAgent?: string;
}

export async function logActivity(db: D1Database, entry: ActivityLogInput): Promise<void> {
  try {
    const metaJson = JSON.stringify(entry.metadata ?? {}).slice(0, 2000);
    await db
      .prepare(
        `INSERT INTO activity_log
         (user_email, user_name, user_role, event_type, target_type, target_id, target_label, metadata_json, path, country, user_agent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        entry.userEmail.toLowerCase().slice(0, 180),
        (entry.userName || '').slice(0, 120),
        (entry.userRole || 'member').slice(0, 24),
        entry.eventType.slice(0, 64),
        (entry.targetType || '').slice(0, 48),
        (entry.targetId || '').slice(0, 140),
        (entry.targetLabel || '').slice(0, 180),
        metaJson,
        (entry.path || '').slice(0, 240),
        (entry.country || '').slice(0, 12),
        (entry.userAgent || '').slice(0, 240),
      )
      .run();
  } catch (err) {
    console.error('logActivity non-fatal warning:', err);
  }
}

interface TelemetryPayloadItem {
  eventType?: unknown;
  targetType?: unknown;
  targetId?: unknown;
  targetLabel?: unknown;
  metadata?: unknown;
  path?: unknown;
}

export async function handleTelemetryPost(
  db: D1Database,
  request: Request,
  viewer: { email: string; name: string; role: string },
): Promise<Response> {
  let body: { events?: TelemetryPayloadItem[] } & TelemetryPayloadItem;
  try {
    body = (await request.json()) as { events?: TelemetryPayloadItem[] } & TelemetryPayloadItem;
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  const rawItems: TelemetryPayloadItem[] = Array.isArray(body.events)
    ? body.events.slice(0, 25)
    : body.eventType
      ? [body]
      : [];

  if (rawItems.length === 0) {
    return new Response(JSON.stringify({ ok: true, recorded: 0 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  const country = (request.headers.get('cf-ipcountry') || '').slice(0, 12);
  const userAgent = (request.headers.get('user-agent') || '').slice(0, 240);
  const stmts: D1PreparedStatement[] = [];

  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const eventType = typeof item.eventType === 'string' ? item.eventType.trim().slice(0, 64) : '';
    if (!eventType || !/^[a-zA-Z0-9_.:-]+$/.test(eventType)) continue;
    const targetType = typeof item.targetType === 'string' ? item.targetType.trim().slice(0, 48) : '';
    const targetId = typeof item.targetId === 'string' ? item.targetId.trim().slice(0, 140) : '';
    const targetLabel = typeof item.targetLabel === 'string' ? item.targetLabel.trim().slice(0, 180) : '';
    const path = typeof item.path === 'string' ? item.path.trim().slice(0, 240) : '';
    let metaJson = '{}';
    if (item.metadata && typeof item.metadata === 'object' && !Array.isArray(item.metadata)) {
      try {
        metaJson = JSON.stringify(item.metadata).slice(0, 2000);
      } catch {
        metaJson = '{}';
      }
    }

    stmts.push(
      db
        .prepare(
          `INSERT INTO activity_log
           (user_email, user_name, user_role, event_type, target_type, target_id, target_label, metadata_json, path, country, user_agent)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          viewer.email.toLowerCase(),
          viewer.name.slice(0, 120),
          viewer.role.slice(0, 24),
          eventType,
          targetType,
          targetId,
          targetLabel,
          metaJson,
          path,
          country,
          userAgent,
        ),
    );
  }

  if (stmts.length > 0) {
    try {
      await db.batch(stmts);
    } catch (err) {
      console.error('/api/telemetry/event D1 batch error:', err);
    }
  }

  return new Response(JSON.stringify({ ok: true, recorded: stmts.length }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

interface ActivityRow {
  id: number;
  user_email: string;
  user_name: string;
  user_role: string;
  event_type: string;
  target_type: string;
  target_id: string;
  target_label: string;
  metadata_json: string;
  path: string;
  country: string;
  user_agent: string;
  created_at: string;
}

export async function handleAdminActivityGet(db: D1Database, url: URL): Promise<Response> {
  const limit = Math.max(1, Math.min(300, Number(url.searchParams.get('limit') || '150') || 150));
  const days = Math.max(1, Math.min(365, Number(url.searchParams.get('days') || '30') || 30));
  const userFilter = (url.searchParams.get('user') || '').trim().toLowerCase();
  const typeFilter = (url.searchParams.get('type') || '').trim();

  const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString().replace('T', ' ').slice(0, 19);

  const whereClauses: string[] = ['created_at >= ?'];
  const binds: unknown[] = [sinceIso];

  if (userFilter) {
    whereClauses.push('LOWER(user_email) = ?');
    binds.push(userFilter);
  }
  if (typeFilter) {
    whereClauses.push('event_type = ?');
    binds.push(typeFilter);
  }

  const whereSql = whereClauses.join(' AND ');

  try {
    const [eventsRes, allSummaryRes] = await Promise.all([
      db
        .prepare(
          `SELECT id, user_email, user_name, user_role, event_type, target_type, target_id, target_label, metadata_json, path, country, user_agent, created_at
           FROM activity_log
           WHERE ${whereSql}
           ORDER BY id DESC
           LIMIT ?`,
        )
        .bind(...binds, limit)
        .all<ActivityRow>(),
      db
        .prepare(
          `SELECT user_email, user_name, user_role, event_type, target_type, target_id, target_label, metadata_json, created_at
           FROM activity_log
           WHERE created_at >= ?
           ORDER BY id DESC
           LIMIT 2500`,
        )
        .bind(sinceIso)
        .all<ActivityRow>(),
    ]);

    const events = (eventsRes.results || []).map((r) => {
      let metadata: Record<string, unknown> = {};
      try {
        metadata = JSON.parse(r.metadata_json || '{}') as Record<string, unknown>;
      } catch {
        metadata = {};
      }
      return {
        id: r.id,
        userEmail: r.user_email,
        userName: r.user_name,
        userRole: r.user_role,
        eventType: r.event_type,
        targetType: r.target_type,
        targetId: r.target_id,
        targetLabel: r.target_label,
        metadata,
        path: r.path,
        country: r.country,
        createdAt: r.created_at,
      };
    });

    const summaryRows = allSummaryRes.results || [];
    const byUserMap = new Map<
      string,
      { email: string; name: string; role: string; count: number; lastSeen: string; archivistCount: number }
    >();
    const byEventType: Record<string, number> = {};
    const topPeopleMap = new Map<string, { id: string; label: string; count: number }>();
    const topStoriesMap = new Map<string, { id: string; label: string; count: number }>();
    const recentQuestions: Array<{
      userEmail: string;
      userName: string;
      question: string;
      model?: string;
      createdAt: string;
    }> = [];

    for (const r of summaryRows) {
      const email = r.user_email.toLowerCase();
      const prevU = byUserMap.get(email) || {
        email,
        name: r.user_name || email,
        role: r.user_role || 'member',
        count: 0,
        lastSeen: r.created_at,
        archivistCount: 0,
      };
      prevU.count += 1;
      if (r.event_type === 'archivist_chat' || r.event_type === 'archivist_voice') prevU.archivistCount += 1;
      if (r.created_at > prevU.lastSeen) prevU.lastSeen = r.created_at;
      if (r.user_name && prevU.name === email) prevU.name = r.user_name;
      byUserMap.set(email, prevU);

      byEventType[r.event_type] = (byEventType[r.event_type] || 0) + 1;

      if (r.event_type === 'person_view' && r.target_id) {
        const cur = topPeopleMap.get(r.target_id) || {
          id: r.target_id,
          label: r.target_label || r.target_id,
          count: 0,
        };
        cur.count += 1;
        topPeopleMap.set(r.target_id, cur);
      }

      if (r.event_type === 'story_view' && r.target_id) {
        const cur = topStoriesMap.get(r.target_id) || {
          id: r.target_id,
          label: r.target_label || r.target_id,
          count: 0,
        };
        cur.count += 1;
        topStoriesMap.set(r.target_id, cur);
      }

      if (r.event_type === 'archivist_chat' && recentQuestions.length < 25) {
        let meta: Record<string, unknown> = {};
        try {
          meta = JSON.parse(r.metadata_json || '{}') as Record<string, unknown>;
        } catch {}
        const q = typeof meta.question === 'string' ? meta.question : r.target_label;
        if (q) {
          recentQuestions.push({
            userEmail: email,
            userName: r.user_name || email,
            question: q,
            model: typeof meta.model === 'string' ? meta.model : undefined,
            createdAt: r.created_at,
          });
        }
      }
    }

    const byUser = Array.from(byUserMap.values()).sort((a, b) => b.count - a.count);
    const topPeople = Array.from(topPeopleMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);
    const topStories = Array.from(topStoriesMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);

    return new Response(
      JSON.stringify({
        events,
        summary: {
          days,
          totalEvents: summaryRows.length,
          uniqueUsers: byUserMap.size,
          byUser,
          byEventType,
          topPeople,
          topStories,
          recentQuestions,
        },
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  } catch (err) {
    console.error('/api/admin/telemetry error:', err);
    return new Response(JSON.stringify({ error: 'Could not load activity log' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
}
