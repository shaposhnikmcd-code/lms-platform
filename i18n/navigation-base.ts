import { createNavigation } from "next-intl/navigation";
import { routing } from "./routing";

/// Сирі хелпери next-intl. Напряму імпортувати лише з components/ViewTransitionLink.tsx —
/// решта коду бере `Link` з `@/i18n/navigation`, де він обгорнутий переходом сторінок.
export const { Link: IntlLink, useRouter, usePathname, redirect } = createNavigation(routing);
