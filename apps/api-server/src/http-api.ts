import express from "express";
import {
  createActivity,
  createSession,
  createTeacher,
  deleteActivity,
  deleteSession,
  findSessionTeacher,
  findTeacherByKey,
  getLessonDetail,
  listActivities,
  listLessons,
  nameKey,
  resetTeacherPassword,
  toTeacher,
  touchLogin,
  updateTeacherProfile,
  verifyPassword,
  type Teacher
} from "./db";

const ADMIN_PIN = (process.env.HUABAN_ADMIN_PIN ?? "").trim();

function readToken(request: express.Request) {
  const header = String(request.headers["x-teacher-token"] ?? "").trim();
  if (header) {
    return header;
  }
  const authorization = String(request.headers.authorization ?? "");
  return authorization.toLowerCase().startsWith("bearer ") ? authorization.slice(7).trim() : "";
}

export function createHttpApi() {
  const router = express.Router();

  async function requireTeacher(
    request: express.Request,
    response: express.Response
  ): Promise<Teacher | null> {
    const teacher = await findSessionTeacher(readToken(request));
    if (!teacher) {
      response.status(401).json({ ok: false, error: "请先登录教师账号" });
      return null;
    }
    return teacher;
  }

  router.post("/auth/login", async (request, response) => {
    try {
      const name = String(request.body?.name ?? "").trim();
      const password = String(request.body?.password ?? "");
      const adminPin = String(request.body?.adminPin ?? "").trim();
      const school = request.body?.school ? String(request.body.school) : null;

      if (!name || name.length > 20) {
        response.status(400).json({ ok: false, error: "请填写教师姓名" });
        return;
      }
      if (!password || password.length < 4) {
        response.status(400).json({ ok: false, error: "密码至少 4 位" });
        return;
      }

      const adminOk = Boolean(adminPin) && Boolean(ADMIN_PIN) && adminPin === ADMIN_PIN;
      const key = nameKey(name);
      const existing = await findTeacherByKey(key);

      if (!existing) {
        if (!adminOk) {
          response.status(400).json({
            ok: false,
            error: "还没有这个老师的账号，请让管理员用管理口令初始化一次"
          });
          return;
        }
        const created = await createTeacher({ name, password, school, isAdmin: true });
        const token = await createSession(created.id);
        await touchLogin(created.id);
        response.json({ ok: true, token, teacher: created, created: true });
        return;
      }

      if (adminOk) {
        // 管理员用口令登录 = 初始化/重置该老师密码
        await resetTeacherPassword(existing.id, password);
      } else if (!verifyPassword(password, existing.password_hash)) {
        response.status(401).json({ ok: false, error: "密码不对，请再试一次" });
        return;
      }

      const token = await createSession(existing.id);
      await touchLogin(existing.id);
      // 用统一的 toTeacher 输出，别再手写一遍字段（会漏掉班级/名单）
      response.json({ ok: true, token, teacher: toTeacher(existing) });
    } catch (error) {
      response.status(500).json({ ok: false, error: "登录失败：" + String(error) });
    }
  });

  /** 保存"我的班"：独立使用只需要一个班 + 一份固定名单，之后每次上课不用再填 */
  router.post("/auth/profile", async (request, response) => {
    const teacher = await requireTeacher(request, response);
    if (!teacher) {
      return;
    }
    const className = request.body?.className === undefined ? undefined : String(request.body.className).slice(0, 20);
    const seatNames = Array.isArray(request.body?.seatNames)
      ? request.body.seatNames.slice(0, 16).map((name: unknown) => String(name ?? "").slice(0, 20))
      : undefined;
    await updateTeacherProfile(teacher.id, { className, seatNames });
    const updated = await findSessionTeacher(readToken(request));
    response.json({ ok: true, teacher: updated });
  });

  router.get("/auth/me", async (request, response) => {
    const teacher = await requireTeacher(request, response);
    if (!teacher) {
      return;
    }
    response.json({ ok: true, teacher });
  });

  router.post("/auth/logout", async (request, response) => {
    await deleteSession(readToken(request));
    response.json({ ok: true });
  });

  router.get("/activities", async (request, response) => {
    const teacher = await requireTeacher(request, response);
    if (!teacher) {
      return;
    }
    response.json({ ok: true, activities: await listActivities(teacher) });
  });

  router.post("/activities", async (request, response) => {
    const teacher = await requireTeacher(request, response);
    if (!teacher) {
      return;
    }
    const title = String(request.body?.title ?? "").trim();
    if (!title) {
      response.status(400).json({ ok: false, error: "课件标题不能为空" });
      return;
    }
    const activity = await createActivity({
      teacher,
      id: request.body?.id ? String(request.body.id) : undefined,
      title,
      description: request.body?.description ? String(request.body.description) : undefined,
      logicType: String(request.body?.logicType ?? "classify"),
      activityConfig: request.body?.activityConfig ?? null,
      pages: request.body?.pages ?? null,
      payload: request.body?.payload ?? null,
      shared: request.body?.shared !== false
    });
    response.json({ ok: true, activity });
  });

  router.delete("/activities/:id", async (request, response) => {
    const teacher = await requireTeacher(request, response);
    if (!teacher) {
      return;
    }
    const removed = await deleteActivity(request.params.id, teacher);
    response.json({ ok: removed, error: removed ? undefined : "只能删除自己创建的课件" });
  });

  router.get("/lessons/history", async (request, response) => {
    const teacher = await requireTeacher(request, response);
    if (!teacher) {
      return;
    }
    const limit = Number(request.query.limit ?? 50);
    response.json({ ok: true, lessons: await listLessons(teacher, Number.isFinite(limit) ? limit : 50) });
  });

  router.get("/lessons/history/:id", async (request, response) => {
    const teacher = await requireTeacher(request, response);
    if (!teacher) {
      return;
    }
    const lesson = await getLessonDetail(request.params.id, teacher);
    if (!lesson) {
      response.status(404).json({ ok: false, error: "没有找到这堂课" });
      return;
    }
    response.json({ ok: true, lesson });
  });

  /** 历史课堂结果 CSV（下课交园里、期末汇总都能用） */
  router.get("/lessons/history/:id/export.csv", async (request, response) => {
    const teacher = await requireTeacher(request, response);
    if (!teacher) {
      return;
    }
    const lesson = await getLessonDetail(request.params.id, teacher);
    if (!lesson) {
      response.status(404).json({ ok: false, error: "没有找到这堂课" });
      return;
    }
    const header = ["座位", "姓名", "正确数", "错误数", "总题数", "得分"];
    const rows = lesson.summary.map((row, index) => [
      String(index + 1),
      String(row.displayName ?? ""),
      String(row.correctCount ?? 0),
      String(row.wrongCount ?? 0),
      String(row.totalCount ?? 0),
      String(row.score ?? 0)
    ]);
    const csv = [header, ...rows]
      .map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\r\n");
    const fileName = `课堂结果-${lesson.roomCode}-${(lesson.endedAt ?? new Date().toISOString()).slice(0, 10)}.csv`;
    response.header("Content-Type", "text/csv; charset=utf-8");
    response.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
    response.send(`\uFEFF${csv}`);
  });

  return router;
}
