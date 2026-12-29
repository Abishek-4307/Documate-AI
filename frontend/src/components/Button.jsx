import { Link } from "react-router-dom";

const VARIANT_CLASSES = {
  primary:
    "bg-blue-600 text-white shadow-sm hover:bg-blue-700 focus-visible:outline-blue-600",
  violet:
    "bg-violet-600 text-white shadow-sm hover:bg-violet-700 focus-visible:outline-violet-600",
  secondary:
    "bg-slate-900 text-white shadow-sm hover:bg-slate-800 focus-visible:outline-slate-900",
  outline:
    "border border-slate-300 bg-white text-slate-800 hover:border-blue-300 hover:bg-blue-50/50 hover:text-blue-700 focus-visible:outline-blue-600",
  ghost:
    "text-slate-700 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-slate-500",
};

const SIZE_CLASSES = {
  sm: "px-3.5 py-2 text-sm rounded-lg gap-1.5",
  md: "px-5 py-2.5 text-sm rounded-xl gap-2",
  lg: "px-6 py-3.5 text-base rounded-xl gap-2.5",
};

export default function Button({
  children,
  variant = "primary",
  size = "md",
  to,
  href,
  type = "button",
  className = "",
  disabled = false,
  ...props
}) {
  const baseClasses =
    "inline-flex items-center justify-center font-semibold transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

  const combinedClasses = `${baseClasses} ${VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary} ${SIZE_CLASSES[size] || SIZE_CLASSES.md} ${className}`;

  if (to) {
    return (
      <Link to={to} className={combinedClasses} {...props}>
        {children}
      </Link>
    );
  }

  if (href) {
    const normalizedHref = typeof href === "string" ? href.trim() : "";
    const isRelativePath =
      normalizedHref.startsWith("/") &&
      !normalizedHref.startsWith("//") &&
      !normalizedHref.startsWith("/\\");
    const isAnchor = normalizedHref.startsWith("#");

    let isExternalHttp = false;
    if (!isRelativePath && !isAnchor && /^https?:\/\//i.test(normalizedHref)) {
      try {
        const parsed = new URL(normalizedHref);
        isExternalHttp =
          parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        isExternalHttp = false;
      }
    }

    const isSafeHref = isRelativePath || isAnchor || isExternalHttp;
    const { rel: callerRel, ...safeProps } = props;
    const resolvedRel = isExternalHttp ? "noopener noreferrer" : callerRel;

    return (
      <a
        {...safeProps}
        href={isSafeHref ? normalizedHref : "#"}
        className={combinedClasses}
        {...(resolvedRel ? { rel: resolvedRel } : {})}
      >
        {children}
      </a>
    );
  }

  return (
    <button
      type={type}
      disabled={disabled}
      className={combinedClasses}
      {...props}
    >
      {children}
    </button>
  );
}
