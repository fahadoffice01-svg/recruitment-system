/**
 * نصوص تُرسل إلى المتصفح في الصفحات العامة وصفحات المتقدم. لوحة التحكم ترسل النصوص كلها من تخطيطها.
 * tests/unit/client-messages.test.ts يتأكد أن القائمة تكفي ولا تزيد.
 */
export const PUBLIC_MESSAGES = ["Account", "Apply", "Auth", "DataRequests", "Header", "Messages", "Profile", "Security", "TalentPool"] as const;
