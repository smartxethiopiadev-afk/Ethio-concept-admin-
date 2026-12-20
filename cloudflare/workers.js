/**
 * Ethio Concept Center — Telegram Receipt & Approval Worker (`workers.js`)
 * SYNCED EDITION: Prevents double-approving or overwriting receipts already
 * approved/rejected from the Admin Dashboard (or another Telegram click).
 *
 * Routes:
 *   GET  /health             -> Health check
 *   POST /submit-receipt     -> Validates session, sends receipt photo + inline buttons to Telegram, saves to Supabase
 *   POST /telegram-webhook   -> Handles /start, /status & Admin Approve/Reject buttons with full status-lock sync
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeEthiopianPhone(raw) {
  let p = String(raw ?? '').replace(/[^0-9+]/g, '').trim();
  if (p.startsWith('+251')) {
    p = '0' + p.slice(4);
  } else if (p.startsWith('251')) {
    p = '0' + p.slice(3);
  }
  return p;
}

function getMissingEnv(env) {
  const required = [
    'TELEGRAM_BOT_TOKEN',
    'TELEGRAM_ADMIN_CHAT_ID',
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
  ];
  return required.filter((k) => !env[k] || String(env[k]).trim() === '');
}

function formatPackageName(packageType, grade) {
  const p = String(packageType ?? '').trim().toLowerCase();
  if (p === 'pkg_all_grades' || p.includes('all_grades')) {
    return 'All Grades VIP (9–12)';
  }
  if (p === 'pkg_exam_12') return 'Grade 12 Entrance Exam (All)';
  if (p === 'pkg_exam_12_natural') return 'Grade 12 Exam (Natural)';
  if (p === 'pkg_exam_12_social') return 'Grade 12 Exam (Social)';
  if (p === 'pkg_note_all') return 'All Grades Short Notes';
  if (p === 'pkg_quiz_all') return 'All Grades Quiz Bank';
  if (p.endsWith('_note')) return `Short Note (${p})`;
  if (p.endsWith('_quiz')) return `Quiz Bank (${p})`;
  if (p.startsWith('pkg_grade_')) {
    return `Grade ${grade} Full Package`;
  }
  return packageType || `Grade ${grade} Package`;
}

function formatDurationLabel(minutes) {
  const m = Number(minutes) || 525600;
  if (m >= 525600) return '1 Year';
  if (m >= 43200) return `${Math.round(m / 43200)} Month(s)`;
  if (m >= 1440) return `${Math.round(m / 1440)} Day(s)`;
  if (m >= 60) return `${Math.round(m / 60)} Hour(s)`;
  return `${m} Min(s)`;
}

function generateCompactSubmissionId() {
  const ts = Date.now().toString(36);
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  return `pay_${ts}_${rand}`;
}

async function telegramCall(env, method, body, isFormData = false) {
  if (!env.TELEGRAM_BOT_TOKEN) {
    return { ok: false, description: 'Missing TELEGRAM_BOT_TOKEN' };
  }
  const url = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`;
  const options = { method: 'POST' };
  if (isFormData) {
    options.body = body;
  } else {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const res = await fetch(url, options);
  return await res.json().catch(() => ({
    ok: false,
    description: `Invalid JSON from Telegram (HTTP ${res.status})`,
  }));
}

async function notifyAdminError(env, title, detail, replyToMessageId = null) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_ADMIN_CHAT_ID) return;
  const text = [
    `🚨 <b>${escapeHtml(title)}</b>`,
    '',
    `<pre>${escapeHtml(String(detail).slice(0, 3200))}</pre>`,
    `🕒 ${escapeHtml(new Date().toISOString())}`,
  ].join('\n');

  const payload = {
    chat_id: String(env.TELEGRAM_ADMIN_CHAT_ID),
    text,
    parse_mode: 'HTML',
  };
  if (replyToMessageId) {
    payload.reply_to_message_id = replyToMessageId;
  }
  await telegramCall(env, 'sendMessage', payload).catch(() => {});
}

async function supabaseRpc(env, fnName, params) {
  const url = `${env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/rpc/${fnName}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify(params),
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch (_) {
    parsed = { raw: text };
  }
  return { ok: res.ok, status: res.status, data: parsed, rawText: text };
}

async function supabaseGetSubmission(env, submissionId) {
  const url = `${env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/payment_submissions?id=eq.${encodeURIComponent(submissionId)}&select=*&limit=1`;
  const res = await fetch(url, {
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    },
  });
  if (!res.ok) return null;
  const rows = await res.json().catch(() => null);
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

async function supabaseInsertPayment(env, row) {
  const url = `${env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/payment_submissions`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify(row),
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch (_) {
    parsed = { raw: text };
  }
  return { ok: res.ok, status: res.status, data: parsed, rawText: text };
}

function buildReceiptCaption({
  submissionId,
  studentName,
  userPhone,
  grade,
  packageType,
  transactionRef,
  amountPaid,
  submittedAtIso,
}) {
  const pkgLabel = formatPackageName(packageType, grade);
  return [
    '🧾 <b>NEW PAYMENT RECEIPT</b>',
    '',
    `👤 <b>Student:</b> ${escapeHtml(studentName)}`,
    `📱 <b>Phone:</b> <code>${escapeHtml(userPhone)}</code>`,
    `🎓 <b>Grade:</b> ${escapeHtml(grade)}`,
    `📦 <b>Selected Package:</b> ${escapeHtml(pkgLabel)}`,
    `🏷 <b>Package ID:</b> <code>${escapeHtml(packageType)}</code>`,
    amountPaid > 0 ? `💰 <b>Amount:</b> ${escapeHtml(amountPaid)} ETB` : null,
    `🆔 <b>Ref:</b> <code>${escapeHtml(transactionRef)}</code>`,
    `🔑 <b>Sub ID:</b> <code>${escapeHtml(submissionId)}</code>`,
    `🕒 <b>Time:</b> ${escapeHtml(submittedAtIso)}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function buildApprovalKeyboard(submissionId) {
  return {
    inline_keyboard: [
      [
        { text: '✅ Approve (1 Year)', callback_data: `a:${submissionId}:525600` },
        { text: '✅ Approve (30 Days)', callback_data: `a:${submissionId}:43200` },
      ],
      [
        { text: '✅ Approve (7 Days)', callback_data: `a:${submissionId}:10080` },
        { text: '✅ Approve (2 Hours)', callback_data: `a:${submissionId}:120` },
      ],
      [
        { text: '❌ Reject Receipt', callback_data: `r:${submissionId}` },
      ],
    ],
  };
}

async function handleSubmitReceipt(request, env) {
  try {
    const missing = getMissingEnv(env);
    if (missing.length > 0) {
      const msg = `Missing worker secrets: ${missing.join(', ')}`;
      await notifyAdminError(env, 'SUBMIT-RECEIPT CONFIG ERROR', msg);
      return jsonResponse({ success: false, error_code: 'CONFIG_ERROR', message: msg }, 500);
    }

    const contentType = request.headers.get('content-type') || '';

    let userPhone = '';
    let studentName = '';
    let grade = 9;
    let packageType = 'pkg_grade_9';
    let durationMinutes = 525600;
    let paymentMethod = 'telegram_receipt';
    let transactionRef = '';
    let amountPaid = 0;
    let sessionToken = '';
    let deviceId = '';
    let imageBlob = null;
    let fileName = 'receipt.jpg';

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      userPhone = sanitizeEthiopianPhone(form.get('user_phone'));
      studentName = String(form.get('student_name') || '').trim();
      grade = parseInt(String(form.get('grade') || '9'), 10) || 9;
      packageType = String(form.get('package_type') || `pkg_grade_${grade}`).trim();
      durationMinutes = parseInt(String(form.get('duration_minutes') || '525600'), 10) || 525600;
      paymentMethod = String(form.get('payment_method') || 'telegram_receipt').trim();
      transactionRef = String(form.get('transaction_ref') || '').trim();
      amountPaid = parseFloat(String(form.get('amount_paid') || '0')) || 0;
      sessionToken = String(form.get('session_token') || '').trim();
      deviceId = String(form.get('device_id') || '').trim();

      const file = form.get('receipt');
      if (file && typeof file !== 'string') {
        imageBlob = file;
        fileName = file.name || 'receipt.jpg';
      }
    } else {
      const body = await request.json().catch(() => null);
      if (!body) {
        return jsonResponse({ success: false, error_code: 'BAD_JSON', message: 'Invalid request body' }, 400);
      }
      userPhone = sanitizeEthiopianPhone(body.user_phone);
      studentName = String(body.student_name || '').trim();
      grade = parseInt(String(body.grade || '9'), 10) || 9;
      packageType = String(body.package_type || `pkg_grade_${grade}`).trim();
      durationMinutes = parseInt(String(body.duration_minutes || '525600'), 10) || 525600;
      paymentMethod = String(body.payment_method || 'telegram_receipt').trim();
      transactionRef = String(body.transaction_ref || '').trim();
      amountPaid = parseFloat(String(body.amount_paid || '0')) || 0;
      sessionToken = String(body.session_token || '').trim();
      deviceId = String(body.device_id || '').trim();

      if (body.image_base64) {
        const binStr = atob(String(body.image_base64));
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) {
          bytes[i] = binStr.charCodeAt(i);
        }
        const ext = String(body.file_extension || 'jpg').replace('.', '').toLowerCase();
        const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
        imageBlob = new Blob([bytes], { type: mime });
        fileName = `receipt.${ext}`;
      }
    }

    if (!userPhone || userPhone.length < 9) {
      return jsonResponse({ success: false, error_code: 'INVALID_PHONE', message: 'Invalid phone number.' }, 400);
    }
    if (!sessionToken || !deviceId) {
      return jsonResponse({ success: false, error_code: 'NO_SESSION', message: 'Authentication session required.' }, 401);
    }
    if (!imageBlob || imageBlob.size === 0) {
      return jsonResponse({ success: false, error_code: 'NO_IMAGE', message: 'Receipt image is required.' }, 400);
    }
    if (imageBlob.size > 8 * 1024 * 1024) {
      return jsonResponse({ success: false, error_code: 'IMAGE_TOO_LARGE', message: 'Image exceeds 8MB limit.' }, 413);
    }

    const sessionCheck = await supabaseRpc(env, 'validate_student_session', {
      p_phone_number: userPhone,
      p_session_token: sessionToken,
      p_device_id: deviceId,
    });

    if (!sessionCheck.ok) {
      await notifyAdminError(
        env,
        'SUPABASE SESSION RPC ERROR',
        `HTTP ${sessionCheck.status}\nPhone: ${userPhone}\n${sessionCheck.rawText}`
      );
      return jsonResponse(
        { success: false, error_code: 'DB_RPC_ERROR', message: 'Could not verify session with server.' },
        502
      );
    }

    if (!sessionCheck.data || sessionCheck.data.valid !== true) {
      return jsonResponse(
        { success: false, error_code: 'SESSION_INVALID', message: 'Session expired or invalid. Please login again.' },
        401
      );
    }

    const resolvedName =
      studentName || sessionCheck.data.full_name || `Student (${userPhone})`;
    const submissionId = generateCompactSubmissionId();
    const effectiveTxRef = transactionRef || `REC-${Date.now()}`;
    const submittedAtIso = new Date().toISOString();

    const caption = buildReceiptCaption({
      submissionId,
      studentName: resolvedName,
      userPhone,
      grade,
      packageType,
      transactionRef: effectiveTxRef,
      amountPaid,
      submittedAtIso,
    });

    const tgForm = new FormData();
    tgForm.append('chat_id', String(env.TELEGRAM_ADMIN_CHAT_ID));
    tgForm.append('photo', imageBlob, fileName);
    tgForm.append('caption', caption);
    tgForm.append('parse_mode', 'HTML');
    tgForm.append('reply_markup', JSON.stringify(buildApprovalKeyboard(submissionId)));

    const tgRes = await telegramCall(env, 'sendPhoto', tgForm, true);
    if (!tgRes || !tgRes.ok || !tgRes.result) {
      const tgErr = tgRes?.description || JSON.stringify(tgRes);
      await notifyAdminError(
        env,
        'TELEGRAM SENDPHOTO ERROR',
        `Phone: ${userPhone}\nPkg: ${packageType}\nError: ${tgErr}`
      );
      return jsonResponse(
        {
          success: false,
          error_code: 'TELEGRAM_ERROR',
          message: 'Failed to forward receipt to Telegram.',
          detail: tgErr,
        },
        502
      );
    }

    const photos = Array.isArray(tgRes.result.photo) ? tgRes.result.photo : [];
    const bestPhoto = photos.length > 0 ? photos[photos.length - 1] : null;
    const telegramFileId = bestPhoto ? String(bestPhoto.file_id) : null;
    const telegramMessageId = tgRes.result.message_id || null;

    const dbInsert = await supabaseInsertPayment(env, {
      id: submissionId,
      user_phone: userPhone,
      student_name: resolvedName,
      grade,
      package_type: packageType,
      duration_minutes: durationMinutes,
      payment_method: paymentMethod,
      transaction_ref: effectiveTxRef,
      telegram_file_id: telegramFileId,
      telegram_message_id: telegramMessageId,
      receipt_image_url: null,
      amount_paid: amountPaid,
      status: 'pending',
      submitted_at: submittedAtIso,
    });

    if (!dbInsert.ok) {
      await notifyAdminError(
        env,
        'SUPABASE INSERT ERROR (payment_submissions)',
        `Sub ID: ${submissionId}\nHTTP ${dbInsert.status}\n${dbInsert.rawText}`,
        telegramMessageId
      );
      return jsonResponse(
        {
          success: false,
          error_code: 'DB_INSERT_ERROR',
          message: 'Receipt sent to Telegram, but database save failed.',
          detail: dbInsert.rawText,
        },
        500
      );
    }

    return jsonResponse({
      success: true,
      submission: {
        id: submissionId,
        user_phone: userPhone,
        student_name: resolvedName,
        grade,
        package_type: packageType,
        duration_minutes: durationMinutes,
        payment_method: paymentMethod,
        transaction_ref: effectiveTxRef,
        telegram_file_id: telegramFileId,
        telegram_message_id: telegramMessageId,
        amount_paid: amountPaid,
        status: 'pending',
        submitted_at: submittedAtIso,
      },
    });
  } catch (err) {
    await notifyAdminError(
      env,
      'UNEXPECTED /submit-receipt ERROR',
      err?.stack || err?.message || String(err)
    );
    return jsonResponse(
      {
        success: false,
        error_code: 'INTERNAL_ERROR',
        message: 'Unexpected server error while submitting receipt.',
        detail: err?.message || String(err),
      },
      500
    );
  }
}

async function handleStatusCommand(env, chatId) {
  const missing = getMissingEnv(env);
  let dbStatus = '❓ Not tested (missing Supabase config)';
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const testUrl = `${env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/payment_submissions?select=id&limit=1`;
      const res = await fetch(testUrl, {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        },
      });
      if (res.ok) {
        dbStatus = '✅ Connected (payment_submissions OK)';
      } else {
        const body = await res.text();
        dbStatus = `❌ HTTP ${res.status}: ${body.slice(0, 200)}`;
      }
    } catch (e) {
      dbStatus = `❌ Network Error: ${e.message}`;
    }
  }

  const msg = [
    '🤖 <b>Ethio Concept Center Payment Bot</b>',
    '',
    `💬 <b>Your Chat ID:</b> <code>${escapeHtml(chatId)}</code>`,
    `🎯 <b>Configured Admin Chat:</b> <code>${escapeHtml(env.TELEGRAM_ADMIN_CHAT_ID || 'NOT SET')}</code>`,
    `🔐 <b>Webhook Secret:</b> ${env.TELEGRAM_WEBHOOK_SECRET ? '✅ Set' : '⚠️ Not set'}`,
    `⚙️ <b>Missing Env Vars:</b> ${missing.length === 0 ? '✅ None' : '❌ ' + escapeHtml(missing.join(', '))}`,
    `🗄 <b>Supabase DB:</b> ${escapeHtml(dbStatus)}`,
    '🔒 <b>Dashboard Sync Guard:</b> ✅ Active',
  ].join('\n');

  await telegramCall(env, 'sendMessage', {
    chat_id: chatId,
    text: msg,
    parse_mode: 'HTML',
  });
}

async function handleTelegramWebhook(request, env) {
  try {
    if (env.TELEGRAM_WEBHOOK_SECRET) {
      const headerSecret = request.headers.get('x-telegram-bot-api-secret-token') || '';
      if (headerSecret !== env.TELEGRAM_WEBHOOK_SECRET) {
        return jsonResponse({ ok: false, error: 'Unauthorized webhook' }, 401);
      }
    }

    const update = await request.json().catch(() => null);
    if (!update) {
      return jsonResponse({ ok: true });
    }

    if (update.message && update.message.text) {
      const text = String(update.message.text).trim();
      const chatId = update.message.chat?.id;
      if (text === '/start' || text === '/ping' || text === '/status') {
        await handleStatusCommand(env, chatId);
      }
      return jsonResponse({ ok: true });
    }

    const cb = update.callback_query;
    if (!cb) {
      return jsonResponse({ ok: true });
    }

    const chatId = cb.message?.chat?.id;
    const messageId = cb.message?.message_id;

    if (String(chatId) !== String(env.TELEGRAM_ADMIN_CHAT_ID)) {
      await telegramCall(env, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: '⛔ Unauthorized admin chat.',
        show_alert: true,
      });
      return jsonResponse({ ok: true });
    }

    const dataStr = String(cb.data || '');
    const parts = dataStr.split(':');
    const action = parts[0];
    const submissionId = parts[1];
    const durationMinutes = parts[2] ? parseInt(parts[2], 10) : 525600;

    if (!submissionId || (action !== 'a' && action !== 'r')) {
      await telegramCall(env, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: `❌ Invalid button data: ${dataStr}`,
        show_alert: true,
      });
      return jsonResponse({ ok: true });
    }

    const adminActor = cb.from?.username
      ? `@${cb.from.username}`
      : cb.from?.first_name || 'Admin';
    const oldCaption = cb.message?.caption || '';

    // ✅ SYNC GUARD: Check current DB status FIRST so Telegram can NEVER approve a
    // receipt rejected in the Admin Dashboard (or reject an already-approved receipt).
    const existing = await supabaseGetSubmission(env, submissionId);
    if (!existing) {
      await telegramCall(env, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: '⚠️ Receipt not found in database.',
        show_alert: true,
      });
      return jsonResponse({ ok: true });
    }

    const currentStatus = String(existing.status || '').toLowerCase();
    if (currentStatus !== 'pending') {
      const statusUpper = currentStatus.toUpperCase();
      const note = existing.rejection_reason || existing.admin_notes || '';
      await telegramCall(env, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: `⚠️ Already ${statusUpper}! Cannot change it here.`,
        show_alert: true,
      });

      const syncedCaption = [
        escapeHtml(oldCaption),
        '',
        currentStatus === 'approved'
          ? `✅ <b>ALREADY APPROVED</b>${note ? ` (${escapeHtml(note)})` : ''}`
          : `❌ <b>ALREADY REJECTED</b>${note ? `\n📝 ${escapeHtml(note)}` : ''}`,
      ]
        .join('\n')
        .slice(0, 1020);

      await telegramCall(env, 'editMessageCaption', {
        chat_id: chatId,
        message_id: messageId,
        caption: syncedCaption,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [] },
      });
      return jsonResponse({ ok: true });
    }

    if (action === 'a') {
      const durationLabel = formatDurationLabel(durationMinutes);
      const rpcRes = await supabaseRpc(env, 'approve_payment_submission', {
        p_submission_id: submissionId,
        p_duration_minutes: durationMinutes,
        p_admin_notes: `Approved (${durationLabel}) via Telegram by ${adminActor}`,
      });

      if (!rpcRes.ok || !rpcRes.data || rpcRes.data.success !== true) {
        const errMsg = rpcRes.data?.message || rpcRes.rawText || `HTTP ${rpcRes.status}`;
        await telegramCall(env, 'answerCallbackQuery', {
          callback_query_id: cb.id,
          text: `❌ Approve Error: ${String(errMsg).slice(0, 170)}`,
          show_alert: true,
        });
        await notifyAdminError(
          env,
          'APPROVE RPC ERROR',
          `Sub ID: ${submissionId}\nHTTP ${rpcRes.status}\n${rpcRes.rawText}`,
          messageId
        );
        return jsonResponse({ ok: true });
      }

      await telegramCall(env, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: `✅ Approved for ${durationLabel}! Student can tap Start Your Package.`,
        show_alert: false,
      });

      const newCaption =
        `${escapeHtml(oldCaption)}\n\n` +
        `✅ <b>APPROVED (${escapeHtml(durationLabel)})</b> via Telegram by ${escapeHtml(adminActor)}\n` +
        `🕒 ${escapeHtml(new Date().toISOString())}`;

      await telegramCall(env, 'editMessageCaption', {
        chat_id: chatId,
        message_id: messageId,
        caption: newCaption.slice(0, 1020),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [] },
      });
    } else if (action === 'r') {
      const rpcRes = await supabaseRpc(env, 'reject_payment_submission', {
        p_submission_id: submissionId,
        p_reason: `Rejected via Telegram by ${adminActor}. Please check screenshot and re-upload.`,
      });

      if (!rpcRes.ok || !rpcRes.data || rpcRes.data.success !== true) {
        const errMsg = rpcRes.data?.message || rpcRes.rawText || `HTTP ${rpcRes.status}`;
        await telegramCall(env, 'answerCallbackQuery', {
          callback_query_id: cb.id,
          text: `❌ Reject Error: ${String(errMsg).slice(0, 170)}`,
          show_alert: true,
        });
        await notifyAdminError(
          env,
          'REJECT RPC ERROR',
          `Sub ID: ${submissionId}\nHTTP ${rpcRes.status}\n${rpcRes.rawText}`,
          messageId
        );
        return jsonResponse({ ok: true });
      }

      await telegramCall(env, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: '❌ Receipt Rejected.',
        show_alert: false,
      });

      const newCaption =
        `${escapeHtml(oldCaption)}\n\n` +
        `❌ <b>REJECTED</b> via Telegram by ${escapeHtml(adminActor)}\n` +
        `🕒 ${escapeHtml(new Date().toISOString())}`;

      await telegramCall(env, 'editMessageCaption', {
        chat_id: chatId,
        message_id: messageId,
        caption: newCaption.slice(0, 1020),
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [] },
      });
    }

    return jsonResponse({ ok: true });
  } catch (err) {
    await notifyAdminError(
      env,
      'UNEXPECTED WEBHOOK ERROR',
      err?.stack || err?.message || String(err)
    );
    return jsonResponse({ ok: false, error: err?.message || String(err) }, 200);
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'GET' && (path === '/' || path === '/health')) {
      const missing = getMissingEnv(env);
      return jsonResponse({
        ok: missing.length === 0,
        service: 'ethio-concept-payment-bot',
        missing_env: missing,
        sync_guard: true,
        timestamp: new Date().toISOString(),
      });
    }

    if (request.method === 'POST' && path === '/submit-receipt') {
      return await handleSubmitReceipt(request, env);
    }

    if (request.method === 'POST' && path === '/telegram-webhook') {
      return await handleTelegramWebhook(request, env);
    }

    return jsonResponse({ ok: false, error: 'Not Found' }, 404);
  },
};
