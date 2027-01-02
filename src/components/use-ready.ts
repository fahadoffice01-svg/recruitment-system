"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * هل اكتمل تحميل الصفحة وصارت تستجيب؟ لما لا يصح قبل ذلك: حقول لا تصل إلى الخادم إلا بعد أن يقرأها المتصفح
 * (أسئلة الوظيفة ومراحلها مثلًا)، أو حقول تتغير بحسب غيرها، أو زر يطلب التأكيد. ما عداها يُرسل مباشرة عبر action.
 * وحقل له value يرجع إلى قيمته الأولى إن كُتب فيه قبل التحميل، فيُمنع الوصول إليه بـ inert أو يُستعمل defaultValue
 */
export const useReady = () => useSyncExternalStore(never, () => true, () => false);
