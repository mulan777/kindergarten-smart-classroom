import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import pg from "pg";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30_000
});

const SCHEMA_SQL = `
create table if not exists hb_teachers (
  id text primary key,
  name text not null,
  name_key text not null unique,
  password_hash text not null,
  school text,
  class_name text,
  seat_names jsonb,
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

-- 老库升级：给已有表补列（独立使用只需要一个班，配置存在老师身上）
alter table hb_teachers add column if not exists class_name text;
alter table hb_teachers add column if not exists seat_names jsonb;

create table if not exists hb_sessions (
  token text primary key,
  teacher_id text not null references hb_teachers(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists hb_activities (
  id text primary key,
  owner_id text not null,
  owner_name text,
  title text not null,
  description text,
  logic_type text not null,
  activity_config jsonb,
  pages jsonb,
  payload jsonb,
  shared boolean not null default true,
  school text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists hb_lessons (
  id text primary key,
  room_code text,
  teacher_id text,
  teacher_name text,
  class_name text,
  title text,
  status text,
  activity_titles jsonb,
  seat_count int not null default 0,
  online_count int not null default 0,
  avg_score int not null default 0,
  summary jsonb,
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists hb_lessons_teacher_idx on hb_lessons(teacher_id, created_at desc);
create index if not exists hb_activities_owner_idx on hb_activities(owner_id, updated_at desc);
create index if not exists hb_sessions_teacher_idx on hb_sessions(teacher_id);
`;

export async function initSchema() {
  await pool.query(SCHEMA_SQL);
}

// ------------------------------------------------------------------ 密码与会话

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const key = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${key}`;
}

export function verifyPassword(password: string, stored: string) {
  const [scheme, salt, key] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !key) {
    return false;
  }
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(key, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function nameKey(name: string) {
  return name.trim().toLowerCase();
}

export interface Teacher {
  id: string;
  name: string;
  school: string | null;
  /** 我带的那个班（独立使用只要一个班） */
  className: string | null;
  /** 这个班固定的 16 个座位名单 */
  seatNames: string[];
  isAdmin: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

interface TeacherRow {
  id: string;
  name: string;
  school: string | null;
  class_name: string | null;
  seat_names: string[] | null;
  is_admin: boolean;
  created_at: Date;
  last_login_at: Date | null;
}

export function toTeacher(row: TeacherRow): Teacher {
  return {
    id: row.id,
    name: row.name,
    school: row.school,
    className: row.class_name,
    seatNames: Array.isArray(row.seat_names) ? row.seat_names : [],
    isAdmin: row.is_admin,
    createdAt: row.created_at.toISOString(),
    lastLoginAt: row.last_login_at ? row.last_login_at.toISOString() : null
  };
}

export async function findTeacherByKey(key: string) {
  const result = await pool.query<TeacherRow & { password_hash: string }>(
    "select id, name, school, class_name, seat_names, is_admin, created_at, last_login_at, password_hash from hb_teachers where name_key = $1",
    [key]
  );
  return result.rows[0] ?? null;
}

export async function createTeacher({
  name,
  password,
  school,
  isAdmin
}: {
  name: string;
  password: string;
  school?: string | null;
  isAdmin?: boolean;
}) {
  const id = `t_${randomBytes(8).toString("hex")}`;
  const result = await pool.query<TeacherRow>(
    `insert into hb_teachers (id, name, name_key, password_hash, school, is_admin)
     values ($1, $2, $3, $4, $5, $6)
     returning id, name, school, class_name, seat_names, is_admin, created_at, last_login_at`,
    [id, name.trim(), nameKey(name), hashPassword(password), school ?? null, Boolean(isAdmin)]
  );
  return toTeacher(result.rows[0]);
}

export async function resetTeacherPassword(id: string, password: string) {
  await pool.query("update hb_teachers set password_hash = $2 where id = $1", [id, hashPassword(password)]);
}

/** 保存我带的班 + 座位名单（独立使用，一个人一个班） */
export async function updateTeacherProfile(
  id: string,
  {
    className,
    seatNames,
    school
  }: { className?: string | null; seatNames?: string[] | null; school?: string | null }
) {
  await pool.query(
    `update hb_teachers set
       class_name = coalesce($2, class_name),
       seat_names = coalesce($3::jsonb, seat_names),
       school = coalesce($4, school)
     where id = $1`,
    [
      id,
      className ?? null,
      seatNames ? JSON.stringify(seatNames) : null,
      school ?? null
    ]
  );
}

export async function touchLogin(id: string) {
  await pool.query("update hb_teachers set last_login_at = now() where id = $1", [id]);
}

export async function createSession(teacherId: string) {
  const token = randomBytes(24).toString("hex");
  await pool.query(
    "insert into hb_sessions (token, teacher_id, expires_at) values ($1, $2, now() + interval '30 days')",
    [token, teacherId]
  );
  return token;
}

export async function findSessionTeacher(token: string) {
  if (!token) {
    return null;
  }
  const result = await pool.query<TeacherRow>(
    `select t.id, t.name, t.school, t.class_name, t.seat_names, t.is_admin, t.created_at, t.last_login_at
     from hb_sessions s join hb_teachers t on t.id = s.teacher_id
     where s.token = $1 and s.expires_at > now()`,
    [token]
  );
  return result.rows[0] ? toTeacher(result.rows[0]) : null;
}

export async function deleteSession(token: string) {
  await pool.query("delete from hb_sessions where token = $1", [token]);
}

// ------------------------------------------------------------------ 课件库

export interface ActivityRecord {
  id: string;
  ownerId: string;
  ownerName: string | null;
  title: string;
  description: string | null;
  logicType: string;
  activityConfig: unknown;
  pages: unknown;
  payload: unknown;
  shared: boolean;
  school: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ActivityRow {
  id: string;
  owner_id: string;
  owner_name: string | null;
  title: string;
  description: string | null;
  logic_type: string;
  activity_config: unknown;
  pages: unknown;
  payload: unknown;
  shared: boolean;
  school: string | null;
  created_at: Date;
  updated_at: Date;
}

function toActivity(row: ActivityRow): ActivityRecord {
  return {
    id: row.id,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    title: row.title,
    description: row.description,
    logicType: row.logic_type,
    activityConfig: row.activity_config,
    pages: row.pages,
    payload: row.payload,
    shared: row.shared,
    school: row.school,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString()
  };
}

export async function listActivities(teacher: Teacher) {
  const result = await pool.query<ActivityRow>(
    `select * from hb_activities
     where owner_id = $1 or shared = true
     order by updated_at desc
     limit 200`,
    [teacher.id]
  );
  return result.rows.map(toActivity);
}

export async function createActivity({
  teacher,
  id,
  title,
  description,
  logicType,
  activityConfig,
  pages,
  payload,
  shared
}: {
  teacher: Teacher;
  id?: string;
  title: string;
  description?: string;
  logicType: string;
  activityConfig: unknown;
  pages: unknown;
  payload?: unknown;
  shared?: boolean;
}) {
  const activityId = id ?? `act_${randomBytes(8).toString("hex")}`;
  const result = await pool.query<ActivityRow>(
    `insert into hb_activities (id, owner_id, owner_name, title, description, logic_type, activity_config, pages, payload, shared, school)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     on conflict (id) do update set
       title = excluded.title,
       description = excluded.description,
       logic_type = excluded.logic_type,
       activity_config = excluded.activity_config,
       pages = excluded.pages,
       payload = excluded.payload,
       shared = excluded.shared,
       updated_at = now()
     returning *`,
    [
      activityId,
      teacher.id,
      teacher.name,
      title,
      description ?? null,
      logicType,
      JSON.stringify(activityConfig ?? null),
      JSON.stringify(pages ?? null),
      JSON.stringify(payload ?? null),
      shared ?? true,
      teacher.school ?? null
    ]
  );
  return toActivity(result.rows[0]);
}

export async function deleteActivity(id: string, teacher: Teacher) {
  const result = await pool.query(
    "delete from hb_activities where id = $1 and owner_id = $2",
    [id, teacher.id]
  );
  return (result.rowCount ?? 0) > 0;
}

// ------------------------------------------------------------------ 历史课堂

export interface LessonRecordInput {
  id: string;
  roomCode: string;
  teacherId: string | null;
  teacherName: string | null;
  className: string | null;
  title: string;
  status: string;
  activityTitles: string[];
  seatCount: number;
  onlineCount: number;
  avgScore: number;
  summary: unknown;
  startedAt: number | null;
  endedAt: number | null;
}

export async function saveLessonRecord(record: LessonRecordInput) {
  await pool.query(
    `insert into hb_lessons
      (id, room_code, teacher_id, teacher_name, class_name, title, status, activity_titles,
       seat_count, online_count, avg_score, summary, started_at, ended_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     on conflict (id) do update set
       status = excluded.status,
       seat_count = excluded.seat_count,
       online_count = excluded.online_count,
       avg_score = excluded.avg_score,
       summary = excluded.summary,
       activity_titles = excluded.activity_titles,
       ended_at = excluded.ended_at`,
    [
      record.id,
      record.roomCode,
      record.teacherId,
      record.teacherName,
      record.className,
      record.title,
      record.status,
      JSON.stringify(record.activityTitles ?? []),
      record.seatCount,
      record.onlineCount,
      record.avgScore,
      JSON.stringify(record.summary ?? []),
      record.startedAt ? new Date(record.startedAt) : null,
      record.endedAt ? new Date(record.endedAt) : null
    ]
  );
}

export async function listLessons(teacher: Teacher, limit = 50) {
  const result = await pool.query(
    `select id, room_code, teacher_name, class_name, title, status, activity_titles,
            seat_count, online_count, avg_score, started_at, ended_at
     from hb_lessons
     where teacher_id = $1 or teacher_id is null
     order by coalesce(ended_at, started_at, created_at) desc
     limit $2`,
    [teacher.id, Math.min(Math.max(limit, 1), 200)]
  );
  return result.rows.map((row) => ({
    id: row.id as string,
    roomCode: row.room_code as string,
    teacherName: row.teacher_name as string | null,
    className: row.class_name as string | null,
    title: row.title as string,
    status: row.status as string,
    activityTitles: (row.activity_titles ?? []) as string[],
    seatCount: row.seat_count as number,
    onlineCount: row.online_count as number,
    avgScore: row.avg_score as number,
    startedAt: row.started_at ? (row.started_at as Date).toISOString() : null,
    endedAt: row.ended_at ? (row.ended_at as Date).toISOString() : null
  }));
}

export async function getLessonDetail(id: string, teacher: Teacher) {
  const result = await pool.query(
    `select * from hb_lessons where id = $1 and (teacher_id = $2 or teacher_id is null)`,
    [id, teacher.id]
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }
  return {
    id: row.id as string,
    roomCode: row.room_code as string,
    title: row.title as string,
    className: row.class_name as string | null,
    teacherName: row.teacher_name as string | null,
    status: row.status as string,
    activityTitles: (row.activity_titles ?? []) as string[],
    avgScore: row.avg_score as number,
    startedAt: row.started_at ? (row.started_at as Date).toISOString() : null,
    endedAt: row.ended_at ? (row.ended_at as Date).toISOString() : null,
    summary: (row.summary ?? []) as Array<Record<string, unknown>>
  };
}
