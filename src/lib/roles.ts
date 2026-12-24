import type {AdminRole, AdminTab} from '../types/admin';

export const ALL_ADMIN_MODULES: Array<{id: AdminTab; label: string; desc: string}> = [
  {id: 'overview', label: 'Overview', desc: 'Dashboard KPIs & overdue queue'},
  {id: 'analytics', label: 'Analytics', desc: 'Revenue, student & exam charts'},
  {id: 'payments', label: 'Payments', desc: 'Verify, approve & reject receipts'},
  {id: 'students', label: 'Students', desc: 'Accounts, device locks & promo grants'},
  {id: 'questions', label: 'Question Links', desc: 'Add & edit Supabase question & entrance JSON links by grade, subject & unit'},
  {id: 'contents', label: 'Content Health', desc: 'PDF notes, question JSONs & videos'},
  {id: 'leaderboard', label: 'G12 Leaderboard', desc: 'National exam mock scores'},
  {id: 'feedback', label: 'Feedback', desc: 'Question error & bug reports'},
  {id: 'playstore', label: 'Google Play Store', desc: 'Downloads, ratings, releases & review replies'},
  {id: 'team', label: 'Team & Invites', desc: 'Invite admins & assign roles'},
  {id: 'settings', label: 'Settings', desc: 'Theme & integration status'},
];

export const ROLE_TEMPLATES: Record<
  AdminRole,
  {label: string; shortLabel: string; description: string; defaultModules: AdminTab[]}
> = {
  super_admin: {
    label: 'Super Admin',
    shortLabel: 'Super Admin',
    description: 'Full access to every module, payments, settings, and team invitations.',
    defaultModules: [
      'overview',
      'analytics',
      'payments',
      'students',
      'questions',
      'contents',
      'leaderboard',
      'feedback',
      'playstore',
      'team',
      'settings',
    ],
  },
  code_admin: {
    label: 'Code Admin',
    shortLabel: 'Code Admin',
    description: 'Manages curriculum assets, question bank, Hugging Face JSONs, Play Store releases, rankings, and bug reports.',
    defaultModules: [
      'overview',
      'analytics',
      'questions',
      'contents',
      'leaderboard',
      'feedback',
      'playstore',
      'settings',
    ],
  },
  finance_admin: {
    label: 'Finance Admin',
    shortLabel: 'Finance Admin',
    description: 'Handles payment receipts, approvals, rejections, and revenue analytics.',
    defaultModules: ['overview', 'analytics', 'payments', 'settings'],
  },
  support_admin: {
    label: 'Support Admin',
    shortLabel: 'Support Admin',
    description: 'Assists students, resets single-device locks, replies to Play Store reviews, and triages feedback reports.',
    defaultModules: ['overview', 'students', 'feedback', 'leaderboard', 'playstore', 'settings'],
  },
};

export function getRoleLabel(role: string): string {
  if (role in ROLE_TEMPLATES) {
    return ROLE_TEMPLATES[role as AdminRole].label;
  }
  return role;
}
