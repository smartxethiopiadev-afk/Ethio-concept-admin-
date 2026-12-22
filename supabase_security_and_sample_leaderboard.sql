-- =============================================================================
-- Ethio Concept Admin — Receipt Anti-Duplicate (Layers 1 & 2) + Sample Leaderboard
-- Run in Supabase SQL Editor. Every statement is idempotent (safe to re-run).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. PAYMENT SUBMISSIONS — Layer 1 & Layer 2 Anti-Duplicate Security Migration
-- -----------------------------------------------------------------------------
ALTER TABLE public.payment_submissions
  ADD COLUMN IF NOT EXISTS receipt_sha256 text,
  ADD COLUMN IF NOT EXISTS receipt_dhash text,
  ADD COLUMN IF NOT EXISTS approved_by text,
  ADD COLUMN IF NOT EXISTS duplicate_override_reason text;

-- Fast lookup indexes for Layer 2 (exact SHA-256 + 64-bit perceptual dHash)
CREATE INDEX IF NOT EXISTS idx_payment_submissions_receipt_sha256
  ON public.payment_submissions (receipt_sha256)
  WHERE receipt_sha256 IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payment_submissions_receipt_dhash
  ON public.payment_submissions (receipt_dhash)
  WHERE receipt_dhash IS NOT NULL;

-- Layer 1: Database-level UNIQUE protection on normalized approved transaction_ref
-- Prevents two admins (or Telegram + Dashboard) from ever approving the same
-- bank/Telebirr reference twice — even weeks apart.
-- (If you already have old duplicate approved rows, review them first.)
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_approved_norm_tx_ref
  ON public.payment_submissions (
    upper(regexp_replace(transaction_ref, '[^A-Za-z0-9]+', '', 'g'))
  )
  WHERE status = 'approved'
    AND transaction_ref IS NOT NULL
    AND btrim(transaction_ref) <> '';

-- Helpful query to inspect any existing duplicate approved transaction refs:
-- SELECT
--   upper(regexp_replace(transaction_ref, '[^A-Za-z0-9]+', '', 'g')) AS norm_ref,
--   COUNT(*) AS approved_count,
--   array_agg(id ORDER BY created_at) AS submission_ids
-- FROM public.payment_submissions
-- WHERE status = 'approved' AND transaction_ref IS NOT NULL AND btrim(transaction_ref) <> ''
-- GROUP BY 1
-- HAVING COUNT(*) > 1;

-- -----------------------------------------------------------------------------
-- 2. SAMPLE GRADE 12 LEADERBOARD DATA (public.student_progress)
-- Matches the exact columns read by GET /api/leaderboard in server/apiApp.ts.
-- Note: Uses existing student IDs automatically if present so FK constraints pass.
-- -----------------------------------------------------------------------------
ALTER TABLE public.student_progress
  ADD COLUMN IF NOT EXISTS student_name text,
  ADD COLUMN IF NOT EXISTS student_phone text,
  ADD COLUMN IF NOT EXISTS grade integer DEFAULT 12,
  ADD COLUMN IF NOT EXISTS subject text DEFAULT 'General',
  ADD COLUMN IF NOT EXISTS exam_12_stream text,
  ADD COLUMN IF NOT EXISTS exam_12_score numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exam_12_correct_count integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exam_12_total_questions integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exam_12_time_seconds integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exam_12_updated_at timestamptz DEFAULT now();

DO $$
DECLARE
  sample_row record;
  v_student_id uuid;
  v_has_students boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.students LIMIT 1) INTO v_has_students;

  FOR sample_row IN
    SELECT * FROM (VALUES
      ('Abebe Kebede',      '0911245890', 'Natural', 'Mathematics',            96.0, 48, 50, 1840, now() - interval '2 hours'),
      ('Tigist Alemu',      '0923456712', 'Natural', 'Physics',                94.0, 47, 50, 1920, now() - interval '4 hours'),
      ('Rahel Desta',       '0705441239', 'Natural', 'Chemistry',              92.0, 46, 50, 2010, now() - interval '6 hours'),
      ('Meron Assefa',      '0912349012', 'Natural', 'Biology',                90.0, 45, 50, 1765, now() - interval '9 hours'),
      ('Yonas Bekele',      '0918774321', 'Natural', 'Information Technology', 88.0, 44, 50, 1590, now() - interval '12 hours'),
      ('Dawit Tesfaye',     '0712883401', 'Social',  'History',                93.0, 46, 50, 1880, now() - interval '3 hours'),
      ('Hanna Mekonnen',    '0941220987', 'Social',  'Economics',              89.0, 44, 50, 2110, now() - interval '5 hours'),
      ('Samuel Worku',      '0927114890', 'Social',  'Geography',              86.0, 43, 50, 2230, now() - interval '8 hours'),
      ('Selamawit Girma',   '0934991205', 'Natural', 'English',                85.0, 42, 50, 1940, now() - interval '15 hours'),
      ('Biniam Tadesse',    '0913556789', 'Social',  'Civics',                 82.0, 41, 50, 2050, now() - interval '1 day')
    ) AS t(
      full_name, phone, stream, subject, score, correct_cnt, total_cnt, time_sec, updated_at
    )
  LOOP
    -- Try matching an existing student by last 9 digits, otherwise borrow first student if FK requires non-null
    v_student_id := NULL;
    IF v_has_students THEN
      SELECT id INTO v_student_id
      FROM public.students
      WHERE right(regexp_replace(coalesce(phone_number, ''), '\D+', '', 'g'), 9)
          = right(regexp_replace(sample_row.phone, '\D+', '', 'g'), 9)
      LIMIT 1;
    END IF;

    -- Skip duplicate sample rows if re-run
    IF NOT EXISTS (
      SELECT 1 FROM public.student_progress
      WHERE student_phone = sample_row.phone
        AND subject = sample_row.subject
    ) THEN
      INSERT INTO public.student_progress (
        student_id,
        student_name,
        student_phone,
        grade,
        subject,
        exam_12_stream,
        exam_12_score,
        exam_12_correct_count,
        exam_12_total_questions,
        exam_12_time_seconds,
        exam_12_updated_at
      ) VALUES (
        v_student_id,
        sample_row.full_name,
        sample_row.phone,
        12,
        sample_row.subject,
        sample_row.stream,
        sample_row.score,
        sample_row.correct_cnt,
        sample_row.total_cnt,
        sample_row.time_sec,
        sample_row.updated_at
      );
    END IF;
  END LOOP;
END $$;

-- Quick verification query:
-- SELECT student_name, student_phone, exam_12_stream, subject, exam_12_score, exam_12_time_seconds
-- FROM public.student_progress
-- ORDER BY exam_12_score DESC, exam_12_time_seconds ASC
-- LIMIT 10;
