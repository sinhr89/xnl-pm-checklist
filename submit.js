/* ===== XN-L 체크리스트 · 자동 채점 + Sysmex 평가 서버 저장 =====
   PM 체크리스트와 설치 체크리스트가 함께 씁니다.
   - 평가 기준(평가표의 '평가 기준')대로 점수 초안을 계산합니다.
   - 'Sysmex에 메일 보내기'를 누르면 Firebase(submissions)에 한 건 저장합니다.
     병원명은 저장하고, 시리얼 번호(S/N)는 저장하지 않습니다.
   - 인터넷이 안 되면 기기에 보관했다가 다음에 앱을 열 때 다시 보냅니다. */
var XNL = (function () {
  var QKEY = "xnl-submit-queue-v1";

  /* ---------- 자동 채점 ---------- */
  function ctx(sub, PM) {
    var h = sub.header || {}, items = sub.items || {}, list = [];
    PM.SCHEMA.groups.forEach(function (g) {
      g.items.forEach(function (it) {
        if (!PM.applicable(it, h)) return;
        var r = items[it.id] || {};
        list.push({ it: it, g: g.id, r: r, j: PM.judge(it, r, h) });
      });
    });
    return {
      list: list,
      groups: function (ids) { return list.filter(function (x) { return ids.indexOf(x.g) >= 0; }); },
      ids: function (ids) { return list.filter(function (x) { return ids.indexOf(x.it.id) >= 0; }); },
      one: function (id) { for (var i = 0; i < list.length; i++) if (list[i].it.id === id) return list[i]; return null; }
    };
  }
  var skip = function (x) { return x.r.s === "N"; };
  var unanswered = function (x) { return !x.r.s; };
  var noValue = function (x) { return x.r.s === "Y" && x.j.state === "none"; };
  var bad = function (x) { return x.j.state === "bad"; };
  var noText = function (x) { return x.r.s === "Y" && !String(x.r.t || "").trim(); };

  /* 규칙: [대상 목록, 조건, 감점, 설명] */
  function deduct(rules) {
    var lost = 0, why = [];
    rules.forEach(function (ru) {
      var n = ru[0].filter(ru[1]).length;
      if (n) { lost += n * ru[2]; why.push(ru[3] + " " + n + "건 (−" + n * ru[2] + ")"); }
    });
    return { lost: lost, why: why };
  }
  function item(n, label, max, d, auto) {
    var s = Math.max(0, max - (d ? d.lost : 0));
    return { n: n, label: label, max: max, score: s, auto: auto !== false, why: d ? d.why : [] };
  }

  var RULES = {
    PM: function (c, sub) {
      var qc = c.ids(["pre_qc"]), test = c.ids(["a_data"]), expl = c.ids(["pre_explain"]);
      var rem = String(sub.remarks || "").trim() ? [] : [{}];
      return [
        item(1, "기록 완전성", 15, deduct([[c.list, unanswered, 2, "미입력"]])),
        item(2, "소모품 사용량 확인", 15, deduct([
          [c.groups(["consum"]), function (x) { return x.r.s === "Y" && !String(x.r.c || "").trim(); }, 2, "동작 횟수 누락"],
          [c.groups(["consum"]), skip, 2, "미실시"]])),
        item(3, "세척 · 세정", 15, deduct([[c.groups(["chflt", "inclean", "rbc", "sampler"]), skip, 3, "미실시"]])),
        item(4, "측정 · 조정값", 20, deduct([
          [c.groups(["press", "elec"]), noValue, 3, "값 누락"],
          [c.groups(["press", "elec"]), skip, 3, "미실시"],
          [c.groups(["press", "elec"]), bad, 5, "기준 벗어남"]])),
        item(5, "샘플 및 QC 테스트", 15, deduct([
          [qc, skip, 5, "QC chart 미확인"],
          [test, skip, 10, "샘플 및 QC 테스트 미실시"],
          [test, noText, 5, "테스트 결과 기록 없음"]])),
        item(6, "보고서 정확성", 10, null, false),
        item(7, "고객 설명 · 비고", 10, deduct([
          [expl, skip, 5, "고객 설명 미실시"],
          [rem, function () { return true; }, 3, "비고 없음"]]))
      ];
    },
    INST: function (c) {
      var mea = c.ids(["op_press", "op_vac", "op_hgb", "op_asb"]);
      return [
        item(1, "설치 환경", 15, deduct([[c.groups(["env"]), skip, 3, "미확인"]])),
        item(2, "개봉 · 고정물 · 연결", 15, deduct([
          [c.groups(["unpack", "fix", "conn", "periph"]).filter(function (x) { return x.it.id !== "cn_drain"; }), skip, 3, "누락"],
          [c.ids(["cn_drain"]), skip, 5, "배수 튜브 미고정"]])),
        item(3, "소프트웨어 설정", 15, deduct([[c.groups(["soft"]), skip, 5, "누락"]])),
        item(4, "압력 · 진공 · 블랭크", 20, deduct([
          [mea, noValue, 4, "값 누락"],
          [mea, skip, 4, "미실시"],
          [mea, bad, 5, "기준 벗어남"]])),
        item(5, "정상 검체 · 에러 기록", 20, deduct([
          [c.ids(["dt_normal"]), skip, 10, "정상 검체 확인 미실시"],
          [c.ids(["dt_normal"]), noText, 5, "정상 검체 결과 기록 없음"],
          [c.ids(["dt_error"]), function (x) { return skip(x) || noText(x); }, 5, "에러 내용 누락"]])),
        item(6, "기록 · 보고서 정확성", 15, deduct([[c.list, unanswered, 2, "미입력"]]))
      ];
    }
  };

  function score(type, sub, PM) {
    var items = RULES[type](ctx(sub, PM), sub);
    return { items: items, total: items.reduce(function (a, b) { return a + b.score; }, 0) };
  }

  function issues(sub, PM) {
    var h = sub.header || {}, out = [];
    PM.SCHEMA.groups.forEach(function (g) {
      g.items.forEach(function (it) {
        if (!PM.applicable(it, h)) return;
        var j = PM.judge(it, (sub.items || {})[it.id] || {}, h);
        if (j.state === "bad") out.push("기준 벗어남 · " + it.label + ": " + j.value + (j.note ? " (" + j.note + ")" : ""));
        else if (j.state === "skip") out.push("미실시 · " + it.label);
        else if (j.state === "none") out.push("미입력 · " + it.label);
      });
    });
    return out.slice(0, 60);
  }

  /* ---------- 서버 저장 (Firestore REST) ---------- */
  function cfg() { var c = window.FB_CONFIG || {}; return c.apiKey && c.projectId ? c : null; }
  function enc(v) {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === "boolean") return { booleanValue: v };
    if (typeof v === "number") return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === "string") return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
    var f = {}; Object.keys(v).forEach(function (k) { f[k] = enc(v[k]); });
    return { mapValue: { fields: f } };
  }
  function cut(s, n) { s = String(s == null ? "" : s).trim(); return s.length > n ? s.slice(0, n) : s; }

  function record(type, sub, PM) {
    var h = sub.header || {}, s = PM.summary(sub);
    return {
      type: type,
      form: cut(sub.schema, 120),
      dealer: cut(h.dealer, 100),
      engineer: cut(h.engineer, 60),
      facility: cut(h.facility, 200),
      model: cut(h.model, 20),
      ret: !!h.ret,
      date: cut(h.date, 20),
      result: cut(h.result || "", 40),
      createdAt: cut(sub.createdAt, 20),
      hash: cut(sub.hash, 64),
      summary: { total: s.total, ok: s.ok, bad: s.bad, skip: s.skip, none: s.none, na: s.na },
      score: score(type, sub, PM),
      issues: issues(sub, PM),
      raw: JSON.stringify({ items: sub.items || {}, remarks: sub.remarks || "" }).slice(0, 60000)
    };
  }

  function queue() { try { return JSON.parse(localStorage.getItem(QKEY) || "[]"); } catch (e) { return []; } }
  function setQueue(q) { try { localStorage.setItem(QKEY, JSON.stringify(q)); } catch (e) {} }

  var toastEl = null, toastT = null;
  function toast(text, kind) {
    if (!document.body) return;
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.setAttribute("role", "status");
      toastEl.style.cssText = "position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:50;max-width:92vw;padding:9px 16px;border-radius:999px;font:600 13px/1.4 'Pretendard','Malgun Gothic',system-ui,sans-serif;box-shadow:0 8px 24px rgba(22,45,80,.16);transition:opacity .3s";
      document.body.appendChild(toastEl);
    }
    var c = kind === "ok" ? ["#E7F5EE", "#1F6E48"] : kind === "warn" ? ["#FFF5E3", "#8A5A00"] : ["#EDF3FA", "#163E6E"];
    toastEl.style.background = c[0]; toastEl.style.color = c[1];
    toastEl.textContent = text; toastEl.style.opacity = "1";
    clearTimeout(toastT); toastT = setTimeout(function () { toastEl.style.opacity = "0"; }, 5000);
  }

  var flushing = false;
  function flush(loud) {
    var c = cfg(), q = queue();
    if (!c || !q.length || flushing) return;
    if (!navigator.onLine) { if (loud) toast("오프라인 · 평가 서버 전송은 인터넷이 연결되면 자동으로 합니다", "warn"); return; }
    flushing = true;
    var left = [], sent = 0;
    var base = "https://firestore.googleapis.com/v1/projects/" + encodeURIComponent(c.projectId) + "/databases/(default)/documents/submissions";
    var next = function (i) {
      if (i >= q.length) {
        flushing = false; setQueue(left);
        if (loud || sent) toast(left.length ? "평가 서버 전송 대기 " + left.length + "건 · 다음에 다시 보냅니다" : "Sysmex 평가 서버에 저장했습니다", left.length ? "warn" : "ok");
        return;
      }
      var job = q[i];
      fetch(base + "?documentId=" + encodeURIComponent(job.id) + "&key=" + encodeURIComponent(c.apiKey), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields: enc(job.doc).mapValue.fields })
      }).then(function (r) {
        if (r.ok || r.status === 409) sent++;            /* 409: 이미 저장된 같은 보고서 */
        else if (r.status >= 500 || r.status === 429) left.push(job);
        /* 400·403: 형식이나 규칙에 맞지 않음 → 다시 보내도 안 되므로 버림 (메일은 따로 감) */
      }).catch(function () { left.push(job); }).then(function () { next(i + 1); });
    };
    next(0);
  }

  function send(type, sub, PM) {
    if (!cfg()) return;
    try {
      var doc = record(type, sub, PM), q = queue();
      var id = type + "-" + String(sub.hash || Date.now()).slice(0, 24);
      if (!q.some(function (j) { return j.id === id; })) q.push({ id: id, doc: doc });
      setQueue(q.slice(-50));
      flush(true);
    } catch (e) { /* 채점·저장에 실패해도 메일 보내기는 그대로 진행 */ }
  }

  window.addEventListener("online", function () { flush(false); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { flush(false); });
  else flush(false);

  return { score: score, issues: issues, record: record, send: send, flush: flush };
})();
