// A small PostgREST stand-in on top of the test database, enough for the real
// scripts and supabase-js to run unchanged against it.
import http from 'node:http'

export function serve(t, port, accounts = []) {
  const cols = new Map()
  const columnsOf = async (tb) => { if (!cols.has(tb)) cols.set(tb, (await t.root(`select column_name from information_schema.columns where table_schema = 'public' and table_name = $1`, [tb])).map((r) => r.column_name)); return cols.get(tb) }
  const q = (s) => '"' + s.replace(/"/g, '') + '"'
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (d) => { body += d }).on('end', async () => {
      const u = new URL(req.url, 'http://x'), send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(obj === undefined ? '' : JSON.stringify(obj)) }
      try {
        if (u.pathname === '/auth/v1/admin/users') return send(200, { users: u.searchParams.get('page') === '1' ? accounts.map((id) => ({ id })) : [], aud: 'authenticated' })
        const tb = u.pathname.split('/').pop(), known = await columnsOf(tb)
        if (!known.length) return send(404, { code: 'PGRST205', message: `Could not find the table 'public.${tb}' in the schema cache` })
        const params = [], where = []
        for (const [k, v] of u.searchParams) {
          if (!known.includes(k)) continue
          if (v.startsWith('eq.')) { params.push(v.slice(3)); where.push(`${q(k)}::text = $${params.length}`) }
          else if (v.startsWith('in.')) { params.push(v.slice(4, -1).split(',').map((x) => x.replace(/^"|"$/g, ''))); where.push(`${q(k)}::text = any ($${params.length}::text[])`) }
          else if (v.startsWith('cs.')) { params.push(v.slice(3)); where.push(`${q(k)} @> $${params.length}::${v.startsWith('cs.{"') && v.includes('":') ? 'jsonb' : 'text[]'}`) }
          else if (v === 'not.is.null') where.push(`${q(k)} is not null`)
        }
        const cond = where.length ? ' where ' + where.join(' and ') : '', prefer = req.headers.prefer || ''
        let sql, p = params
        if (req.method === 'GET') {
          const order = (u.searchParams.get('order') || '').split(',').filter(Boolean).map((o) => q(o.split('.')[0])).join(', ')
          sql = `select * from public.${q(tb)}${cond}${order ? ' order by ' + order : ''} limit ${Math.min(1000, +(u.searchParams.get('limit') || 1000))} offset ${+(u.searchParams.get('offset') || 0)}`
          const r = await t.as('service', `select coalesce(jsonb_agg(to_jsonb(x)), '[]') j from (${sql}) x`, p)
          return r.error ? send(400, { code: r.code, message: r.error }) : send(200, r.rows[0].j)
        }
        if (req.method === 'DELETE') sql = `delete from public.${q(tb)}${cond}`
        else {
          const rows = [].concat(JSON.parse(body)), keys = [...new Set(rows.flatMap(Object.keys))].map(q)
          if (req.method === 'PATCH') { p = [...params, JSON.stringify(rows[0])]; sql = `update public.${q(tb)} set ${keys.map((k) => `${k} = r.${k}`).join(', ')} from jsonb_populate_record(null::public.${q(tb)}, $${p.length}) r${cond.replace(/"(\w+)"::text/g, `public.${q(tb)}."$1"::text`)}` }
          else {
            p = [JSON.stringify(rows)]
            sql = `insert into public.${q(tb)} (${keys}) select ${keys} from jsonb_populate_recordset(null::public.${q(tb)}, $1)`
            const on = u.searchParams.get('on_conflict')
            if (on && prefer.includes('merge-duplicates')) sql += ` on conflict (${on.split(',').map(q)}) do update set ${keys.map((k) => `${k} = excluded.${k}`).join(', ')}`
            else if (on) sql += ` on conflict (${on.split(',').map(q)}) do nothing`
          }
        }
        const r = await t.as('service', sql, p)
        return r.error ? send(r.code === '42501' ? 403 : 400, { code: r.code, message: r.error }) : send(204)
      } catch (e) { send(500, { message: 'harness: ' + e.message }) }
    })
  })
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r(server)))
}
