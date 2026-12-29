import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, Globe, Lock, MailOpen, ShieldCheck, UserPlus, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { ROLE_DESCRIPTIONS, ROLE_LABELS, formatDateTime, t } from '../lib/i18n';
import type { InvitePreview, Lang, PublicUser } from '../types';
import { BrandMark } from './BrandMark';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT_CLASS } from './ui';

interface AuthScreenProps {
  lang: Lang;
  hasOwner: boolean;
  onToggleLang: () => void;
  onAuthenticated: (user: PublicUser) => void;
}

export function AuthScreen({ lang, hasOwner, onToggleLang, onAuthenticated }: AuthScreenProps) {
  const [urlInviteToken, setUrlInviteToken] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('invite') || '').trim();
  });

  const [mode, setMode] = useState<'setup' | 'login' | 'invite'>(() => {
    const params = new URLSearchParams(window.location.search);
    if (hasOwner && params.get('invite')) return 'invite';
    return hasOwner ? 'login' : 'setup';
  });

  // Invite preview card state when user lands with ?invite=TOKEN
  const [invitePreview, setInvitePreview] = useState<InvitePreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [inviteDecision, setInviteDecision] = useState<'pending' | 'accepted' | 'declined'>('pending');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteToken, setInviteToken] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('invite') || '').trim();
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!hasOwner || !urlInviteToken) return;
    let active = true;
    setLoadingPreview(true);
    api
      .previewInvite(urlInviteToken)
      .then((res) => {
        if (active) setInvitePreview(res);
      })
      .catch(() => {
        if (active) setInvitePreview(null);
      })
      .finally(() => {
        if (active) setLoadingPreview(false);
      });
    return () => {
      active = false;
    };
  }, [hasOwner, urlInviteToken]);

  async function handleDeclineInvite() {
    setError('');
    setDeclining(true);
    try {
      if (urlInviteToken) {
        await api.declineInvite(urlInviteToken);
      }
    } catch {
      // Even if request fails, still clear link locally and avoid creating any account
    } finally {
      setDeclining(false);
      setInviteDecision('declined');
      if (window.location.search.includes('invite=')) {
        window.history.replaceState({}, '', window.location.pathname);
      }
    }
  }

  function handleReturnFromDecline() {
    setUrlInviteToken('');
    setInviteToken('');
    setInvitePreview(null);
    setInviteDecision('pending');
    setMode('login');
  }

  function handleAcceptInvite() {
    setInviteDecision('accepted');
    setMode('invite');
    setInviteToken(urlInviteToken);
    if (!name.trim() && invitePreview?.recipientName) {
      setName(invitePreview.recipientName);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (mode === 'setup') {
        const res = await api.setupOwner({ name: name.trim(), email: email.trim(), password });
        onAuthenticated(res.user);
      } else if (mode === 'login') {
        const res = await api.login({ email: email.trim(), password });
        onAuthenticated(res.user);
      } else {
        const res = await api.registerInvite({
          inviteToken: inviteToken.trim(),
          name: name.trim(),
          email: email.trim(),
          password,
        });
        if (window.location.search.includes('invite=')) {
          window.history.replaceState({}, '', window.location.pathname);
        }
        onAuthenticated(res.user);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'INVALID_CREDENTIALS') {
          setError(t(lang, 'بيانات الدخول غير صحيحة.', 'Invalid email/username or password.'));
        } else if (err.code === 'INVITE_EMAIL_MISMATCH') {
          setError(
            t(
              lang,
              'هذا الرابط الشخصي مرتبط ببريد أو اسم مستخدم مختلف. يرجى إدخال الحساب المخصص له أو طلب رابط خاص بك.',
              'This personal invitation link is bound to a different email or username.'
            )
          );
        } else if (err.code === 'INVITE_USED') {
          setError(t(lang, 'تم استخدام رابط الدعوة هذا مسبقاً ولا يمكن استخدامه مرة أخرى.', 'This invitation link has already been used.'));
        } else if (err.code === 'INVITE_EXPIRED') {
          setError(t(lang, 'انتهت صلاحية رابط الدعوة هذا.', 'This invitation link has expired.'));
        } else if (err.code === 'INVITE_REVOKED') {
          setError(t(lang, 'تم إلغاء رابط الدعوة هذا من قِبَل المالك.', 'This invitation link was revoked by the owner.'));
        } else if (err.code === 'INVITE_DECLINED') {
          setError(t(lang, 'تم رفض رابط الدعوة هذا مسبقاً ولم يعد صالحاً.', 'This invitation link was declined and is no longer active.'));
        } else if (err.code === 'INVALID_INVITE') {
          setError(
            t(
              lang,
              'رابط الدعوة غير صالح أو مستخدم أو منتهي الصلاحية.',
              'Invitation link is invalid, already used, or expired.'
            )
          );
        } else if (err.code === 'EMAIL_EXISTS') {
          setError(t(lang, 'هذا البريد أو اسم المستخدم مسجل مسبقاً.', 'This email or username is already registered.'));
        } else {
          setError(err.message);
        }
      } else {
        setError(t(lang, 'حدث خطأ أثناء الاتصال بالخادم.', 'Connection error occurred.'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const showInviteWelcomeCard = hasOwner && Boolean(urlInviteToken) && inviteDecision !== 'accepted';
  const ArrowIcon = lang === 'ar' ? ArrowLeft : ArrowRight;

  return (
    <div className="atelier-grid min-h-screen text-[#1B2825]">
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-5 py-6 sm:px-8 sm:py-8">
        {/* Clean top bar */}
        <header className="flex items-center justify-between gap-6 border-b border-[#DCE2D9] pb-5">
          <div className="flex items-center gap-3">
            <BrandMark className="h-9 w-9 shrink-0" />
            <span className="font-display text-lg font-semibold text-[#1B2825] whitespace-nowrap">
              JAMAATNA SHOOT ROOM
            </span>
          </div>
          <button
            type="button"
            onClick={onToggleLang}
            className="inline-flex items-center gap-2 rounded-lg border border-[#C4CEC0] bg-white px-3 py-1.5 text-xs font-medium text-[#435450] transition-colors hover:border-[#1D6472] hover:text-[#1B2825] whitespace-nowrap shrink-0"
          >
            <Globe className="h-3.5 w-3.5 text-[#1D6472]" />
            <span>{lang === 'ar' ? 'English' : 'العربية'}</span>
          </button>
        </header>

        <div className="my-auto grid gap-10 py-10 lg:grid-cols-12 lg:items-center lg:gap-14">
          {/* Editorial column */}
          <div className="lg:col-span-6">
            <p className="text-xs font-medium text-[#1D6472]">
              {t(lang, 'استوديو التصوير ودفتر المخرج · أرشيف بيت العود', 'Studio Notebook & Archive · Beit Al-Oud')}
            </p>
            <h1 className="mt-3 font-display text-3xl font-semibold leading-tight text-[#1B2825] sm:text-5xl [text-wrap:balance]">
              {t(lang, 'أهلاً بك في مساحة جمعتنا للتصوير!', 'Welcome to the JAMAATNA Shoot Room')}
            </h1>
            <p className="mt-4 max-w-lg text-sm leading-relaxed text-[#435450] sm:text-base">
              {t(
                lang,
                'هنا نخطط، نرتب، ونجمع الصور واللحظات الجميلة في مكان واحد. كل فكرة ولقطة وتفصيل يساهم في بناء عالم جمعتنا.',
                'Here we plan, organize, and gather our photos and memorable details in one calm shared studio. Every idea, frame, and note helps shape the world of JAMAATNA.'
              )}
            </p>

            {/* Typographic studio index */}
            <div className="mt-8 grid max-w-lg grid-cols-3 gap-4 border-t border-[#DCE2D9] pt-6">
              <div>
                <div className="font-mono text-[11px] text-[#1D6472] tabular-nums">01</div>
                <div className="mt-1 text-xs font-bold text-[#1B2825]">
                  {t(lang, 'خطط ولقطات', 'Plans & Shots')}
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-[#52625F]">
                  {t(lang, 'ترتيب الأيام والزوايا والعدسات', 'Days, angles, and lenses')}
                </div>
              </div>
              <div>
                <div className="font-mono text-[11px] text-[#1D6472] tabular-nums">02</div>
                <div className="mt-1 text-xs font-bold text-[#1B2825]">
                  {t(lang, 'أرشيف صور حقيقي', 'Real Photo Archive')}
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-[#52625F]">
                  {t(lang, 'ألبومات مرنة وتنظيم حسب المكان', 'Albums organized by room')}
                </div>
              </div>
              <div>
                <div className="font-mono text-[11px] text-[#1D6472] tabular-nums">03</div>
                <div className="mt-1 text-xs font-bold text-[#1B2825]">
                  {t(lang, 'دعوات شخصية', 'Personal Invites')}
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-[#52625F]">
                  {t(lang, 'روابط فريدة للاستخدام لمرة واحدة', 'Single-use hashed links')}
                </div>
              </div>
            </div>

            <p className="mt-6 max-w-lg text-xs leading-relaxed text-[#62736F]">
              {t(
                lang,
                'ملاحظة الخصوصية والأمان: مساحة خاصة عبر روابط دعوة شخصية مشفّرة بصيغة hash وتُستخدم لمرة واحدة فقط. لا تُمنح أي صلاحية ولا تُعرض أي بيانات قبل قبول الدعوة وإنشاء الحساب.',
                'Privacy & security note: Private workspace accessed via unique, single-use hashed personal invitation links. No access or workspace data is shared before accepting the invitation and creating an account.'
              )}
            </p>
          </div>

          {/* Right / end column: Invitation Preview Card or Auth Sheet */}
          <div className="lg:col-span-6 lg:ps-4">
            {showInviteWelcomeCard ? (
              <div className="frame-corners rounded-2xl border border-[#C4CEC0] bg-white p-6 shadow-sm sm:p-8">
                {inviteDecision === 'declined' ? (
                  <div className="space-y-4 py-4 text-center">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#EDF0EB] text-[#435450]">
                      <X className="h-5 w-5" />
                    </div>
                    <h2 className="font-display text-xl font-semibold text-[#1B2825]">
                      {t(lang, 'تم رفض الدعوة وإيقاف الرابط', 'Invitation Declined')}
                    </h2>
                    <p className="mx-auto max-w-sm text-xs leading-relaxed text-[#52625F]">
                      {t(
                        lang,
                        'لم يتم إنشاء أي حساب أو مشاركة أي بيانات، وتم تعطيل هذا الرابط الشخصي لحمايتك. يمكنك طلب رابط جديد من مالك المساحة إذا غيرت رأيك لاحقاً.',
                        'No account was created, no data was shared, and this personal link has been deactivated. Ask the workspace owner for a new link if you change your mind later.'
                      )}
                    </p>
                    <button type="button" onClick={handleReturnFromDecline} className={BTN_SECONDARY}>
                      <span>{t(lang, 'العودة إلى تسجيل الدخول', 'Back to Sign In')}</span>
                    </button>
                  </div>
                ) : loadingPreview ? (
                  <div className="py-12 text-center text-xs text-[#62736F]">
                    {t(lang, 'جارٍ التحقق من تفاصيل الدعوة...', 'Checking invitation details...')}
                  </div>
                ) : invitePreview && !invitePreview.valid ? (
                  <div className="space-y-4 py-4 text-center">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#F9E8EB] text-[#9B2C3C]">
                      <MailOpen className="h-5 w-5" />
                    </div>
                    <h2 className="font-display text-xl font-semibold text-[#1B2825]">
                      {invitePreview.status === 'used'
                        ? t(lang, 'تم استخدام رابط الدعوة مسبقاً', 'This Invite Was Already Used')
                        : invitePreview.status === 'expired'
                          ? t(lang, 'انتهت صلاحية رابط الدعوة', 'This Invite Has Expired')
                          : invitePreview.status === 'declined'
                            ? t(lang, 'تم رفض رابط الدعوة مسبقاً', 'This Invite Was Declined')
                            : invitePreview.status === 'revoked'
                              ? t(lang, 'تم إلغاء رابط الدعوة', 'This Invite Was Revoked')
                              : t(lang, 'رابط الدعوة غير صالح', 'Invalid Invitation Link')}
                    </h2>
                    <p className="mx-auto max-w-sm text-xs leading-relaxed text-[#52625F]">
                      {t(
                        lang,
                        'يمكنك التواصل مع مالك مساحة العمل لإرسال رابط دعوة شخصي جديد، أو تسجيل الدخول إذا كان لديك حساب بالفعل.',
                        'Ask the workspace owner for a new personal invitation link, or sign in if you already have an account.'
                      )}
                    </p>
                    <button type="button" onClick={handleReturnFromDecline} className={BTN_SECONDARY}>
                      <span>{t(lang, 'الانتقال لتسجيل الدخول', 'Go to Sign In')}</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-5">
                    <div className="flex items-start gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#E3EFF1] text-[#1D6472]">
                        <MailOpen className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#1D6472]">
                          {t(lang, 'دعوة شخصية صالحة · استخدام واحد فقط', 'Valid Personal Invitation · Single Use')}
                        </p>
                        <h2 className="mt-0.5 font-display text-2xl font-semibold text-[#1B2825]">
                          {invitePreview?.workspaceName || 'JAMAATNA SHOOT ROOM'}
                        </h2>
                      </div>
                    </div>

                    <div className="space-y-2 border-y border-[#DCE2D9] py-4 text-sm text-[#435450]">
                      <p className="font-medium text-[#1B2825]">
                        {invitePreview?.recipientName
                          ? t(
                              lang,
                              `أهلاً ${invitePreview.recipientName}، وجودك يضيف للمشروع 🤍`,
                              `Hi ${invitePreview.recipientName}, your presence makes this project brighter 🤍`
                            )
                          : t(lang, 'وجودك يضيف للمشروع 🤍', 'Your presence makes this project brighter 🤍')}
                      </p>
                      <p className="text-xs leading-relaxed text-[#52625F]">
                        {t(
                          lang,
                          'إذا كنت جزءاً من فريق التصوير، شاركنا أفكارك، أضف ملاحظاتك، وساعدنا في ترتيب اللقطات وصناعة شيء جميل معاً.',
                          'If you are part of our shoot team, share your ideas, add your notes, and help us arrange the frames to build something memorable together.'
                        )}
                      </p>
                    </div>

                    <dl className="grid gap-3 text-xs sm:grid-cols-2">
                      {invitePreview?.inviterName && (
                        <div className="rounded-lg bg-[#F6F7F4] p-3">
                          <dt className="text-[#62736F]">{t(lang, 'أرسل الدعوة', 'Invited by')}</dt>
                          <dd className="mt-1 font-bold text-[#1B2825]">{invitePreview.inviterName}</dd>
                        </div>
                      )}
                      {invitePreview?.role && (
                        <div className="rounded-lg bg-[#F6F7F4] p-3">
                          <dt className="text-[#62736F]">{t(lang, 'صلاحيتك في المساحة', 'Your role')}</dt>
                          <dd className="mt-1 font-bold text-[#1D6472]">{ROLE_LABELS[invitePreview.role][lang]}</dd>
                        </div>
                      )}
                    </dl>

                    {invitePreview?.requiresEmailMatch && invitePreview.emailHint && (
                      <div className="flex items-start gap-2 rounded-lg border border-[#1D6472]/25 bg-[#E3EFF1]/55 px-3.5 py-2.5 text-xs text-[#154E5A]">
                        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1D6472]" />
                        <span>
                          {t(
                            lang,
                            `هذا الرابط مخصص ومقيّد بالحساب: `,
                            `This personal link is locked to: `
                          )}
                          <strong className="font-mono" dir="ltr">
                            {invitePreview.emailHint}
                          </strong>
                        </span>
                      </div>
                    )}

                    {invitePreview?.role && (
                      <p className="text-xs leading-relaxed text-[#52625F]">
                        {ROLE_DESCRIPTIONS[invitePreview.role][lang]}
                      </p>
                    )}

                    {invitePreview?.expiresAt && (
                      <p className="font-mono text-[11px] text-[#62736F] tabular-nums">
                        {t(lang, 'صالحة حتى:', 'Valid until:')} {formatDateTime(invitePreview.expiresAt, lang)}
                      </p>
                    )}

                    <div className="flex flex-col gap-2.5 pt-2 sm:flex-row">
                      <button
                        type="button"
                        onClick={handleAcceptInvite}
                        disabled={declining}
                        className={`${BTN_PRIMARY} flex-1 py-2.5 text-sm`}
                      >
                        <Check className="h-4 w-4" />
                        <span>{t(lang, 'قبول الدعوة', 'Accept Invitation')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleDeclineInvite}
                        disabled={declining}
                        className={`${BTN_SECONDARY} py-2.5 text-sm sm:px-5`}
                      >
                        <X className="h-4 w-4" />
                        <span>{declining ? t(lang, 'جارٍ الرفض...', 'Declining...') : t(lang, 'رفض الدعوة', 'Decline')}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="frame-corners rounded-2xl border border-[#C4CEC0] bg-white p-6 shadow-sm sm:p-8">
                {hasOwner ? (
                  <div className="mb-6 flex gap-1 rounded-lg bg-[#EDF0EB] p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        setError('');
                      }}
                      className={`flex-1 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                        mode === 'login'
                          ? 'bg-white text-[#1B2825] shadow-xs'
                          : 'text-[#52625F] hover:text-[#1B2825]'
                      }`}
                    >
                      {t(lang, 'تسجيل الدخول', 'Sign In')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('invite');
                        setError('');
                      }}
                      className={`flex-1 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                        mode === 'invite'
                          ? 'bg-white text-[#1B2825] shadow-xs'
                          : 'text-[#52625F] hover:text-[#1B2825]'
                      }`}
                    >
                      {t(lang, 'لدي رابط دعوة', 'Use Invite Link')}
                    </button>
                  </div>
                ) : (
                  <div className="mb-6 border-b border-[#DCE2D9] pb-4">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#1B2825]">
                      <Lock className="h-4 w-4 text-[#1D6472]" />
                      <span>{t(lang, 'إعداد حساب مالك المساحة', 'Create Workspace Owner')}</span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#52625F]">
                      {t(
                        lang,
                        'هذه أول مرة يُفتح فيها المشروع. أنشئ حسابك الخاص كمالك، ثم يمكنك إرسال رابط دعوة شخصي لكل عضو من الإعدادات.',
                        'First-time setup. Create your owner account, then generate a personal invitation link for each collaborator in Settings.'
                      )}
                    </p>
                  </div>
                )}

                {mode === 'invite' && inviteDecision === 'accepted' && invitePreview?.role && (
                  <div className="mb-5 space-y-1 rounded-lg border border-[#1D6472]/25 bg-[#E3EFF1]/60 px-3.5 py-2.5 text-xs text-[#154E5A]">
                    <div>
                      {t(
                        lang,
                        `أنت على وشك الانضمام إلى «${invitePreview.workspaceName}» بصلاحية ${ROLE_LABELS[invitePreview.role].ar}. أنشئ حسابك الآن للدخول.`,
                        `Joining "${invitePreview.workspaceName}" as ${ROLE_LABELS[invitePreview.role].en}. Create your account to enter.`
                      )}
                    </div>
                    {invitePreview.requiresEmailMatch && invitePreview.emailHint && (
                      <div className="text-[11px] opacity-90">
                        {t(lang, 'استخدم الحساب المرتبط بالرابط: ', 'Use the account bound to this link: ')}
                        <strong className="font-mono" dir="ltr">
                          {invitePreview.emailHint}
                        </strong>
                      </div>
                    )}
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  {mode === 'invite' && inviteDecision !== 'accepted' && (
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                        {t(lang, 'رمز الدعوة الشخصي (من الرابط)', 'Personal Invite Token')}
                      </label>
                      <input
                        type="text"
                        required
                        value={inviteToken}
                        onChange={(e) => setInviteToken(e.target.value.trim())}
                        placeholder={t(lang, 'الصق رمز الدعوة من الرابط الشخصي', 'Paste token from your invite link')}
                        dir="ltr"
                        className={`${INPUT_CLASS} font-mono text-xs text-[#1D6472]`}
                      />
                    </div>
                  )}

                  {(mode === 'setup' || mode === 'invite') && (
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                        {t(lang, 'الاسم الظاهر للفريق', 'Display Name')}
                      </label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={t(lang, 'مثال: سارة أو أحمد', 'e.g. Sara or Ahmed')}
                        className={INPUT_CLASS}
                      />
                    </div>
                  )}

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                      {t(lang, 'البريد الإلكتروني أو اسم المستخدم', 'Email or Username')}
                    </label>
                    <input
                      type="text"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      dir="ltr"
                      autoComplete="username"
                      className={INPUT_CLASS}
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[#435450]">
                      {t(lang, 'كلمة المرور', 'Password')}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={mode === 'login' ? 1 : 8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        mode === 'login'
                          ? '••••••••'
                          : t(lang, '8 أحرف على الأقل', 'At least 8 characters')
                      }
                      dir="ltr"
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      className={INPUT_CLASS}
                    />
                  </div>

                  {error && (
                    <div className="rounded-lg border border-[#9B2C3C]/30 bg-[#F9E8EB] px-3.5 py-2.5 text-xs text-[#9B2C3C]">
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className={`${BTN_PRIMARY} w-full py-2.5 text-sm`}
                  >
                    {mode === 'invite' && <UserPlus className="h-4 w-4" />}
                    <span>
                      {submitting
                        ? t(lang, 'جارٍ التحقق...', 'Please wait...')
                        : mode === 'setup'
                          ? t(lang, 'إنشاء مساحة العمل وبدء المشروع', 'Create Workspace & Start')
                          : mode === 'invite'
                            ? t(lang, 'إنشاء الحساب والانضمام', 'Create Account & Join')
                            : t(lang, 'دخول إلى مساحة جمعتنا', 'Enter Shoot Room')}
                    </span>
                    {!submitting && mode === 'login' && <ArrowIcon className="h-4 w-4" />}
                  </button>
                </form>

                {mode === 'invite' && inviteDecision === 'accepted' && (
                  <button
                    type="button"
                    onClick={() => setInviteDecision('pending')}
                    className="mt-4 block w-full text-center text-xs text-[#62736F] hover:text-[#1D6472]"
                  >
                    {t(lang, 'العودة إلى تفاصيل الدعوة', 'Back to invitation details')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
