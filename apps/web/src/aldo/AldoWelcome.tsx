import { Link } from "@tanstack/react-router";

import { useAldoWorkspaceUsage } from "../state/aldoWorkspaceUsage";
import { AldoStarters } from "./AldoStarters";
import { FOCUS, SURFACE } from "./surface";

/** Only rendered while Home has no messages, work or unresolved decisions. */
export function AldoWelcome(props: { readonly sourceReady: boolean }) {
  const { state, refresh } = useAldoWorkspaceUsage();
  const usage = "usage" in state ? state.usage : null;
  const link = `rounded-sm text-sm font-medium text-primary underline-offset-4 dark:text-blue-300 hover:underline ${FOCUS}`;
  const cheapest = usage?.billing?.plans.reduce<number | null>(
    (price, plan) => (price === null || plan.priceCents < price ? plan.priceCents : price),
    null,
  );
  return (
    <div className="flex flex-col items-start gap-4">
      <section aria-labelledby="aldo-welcome-title" className={`${SURFACE} max-w-[94%] p-4 sm:p-5`}>
        <h1 id="aldo-welcome-title" className="font-semibold text-base leading-6">
          What would you like me to take on?
        </h1>
        <p className="mt-2 text-[15px] leading-6">
          Ask a quick question or hand me a whole project. Tell me what you want done, and I’ll ask
          if I need anything else.
        </p>
      </section>
      <div className={`${SURFACE} max-w-[94%] p-4 text-sm leading-5 sm:p-5`}>
        {usage ? (
          usage.seat ? (
            <>
              <p>
                {usage.seat.org} covers your seat and owns new work. Your team’s access rules apply.
              </p>
              <Link to="/settings/organization" className={`${link} mt-2 inline-block`}>
                Review team terms
              </Link>
            </>
          ) : usage.plan && usage.period?.status === "active" && !usage.billing?.pastDue ? (
            <p>{usage.plan.name} is active. You can type, speak or attach a file.</p>
          ) : usage.configured && !usage.metered ? (
            <p>Your account has included access. You can type, speak or attach a file.</p>
          ) : (
            <>
              <p>
                {usage.billing?.enabled && cheapest != null
                  ? `Jobs need a plan, from ${new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cheapest / 100)} a month. You can draft here for free.`
                  : "Ask your admin for a plan before starting work. You can draft here."}
              </p>
              <Link to="/usage" className={`${link} mt-2 inline-block`}>
                Review plans and access
              </Link>
            </>
          )
        ) : state.status === "error" ? (
          <>
            <p>I couldn’t check your plan. Your draft stays here.</p>
            <button type="button" className={`${link} mt-2`} onClick={refresh}>
              Check again
            </button>
          </>
        ) : (
          <p role="status">Checking your plan… You can draft here.</p>
        )}
      </div>
      <AldoStarters sourceReady={props.sourceReady} />
    </div>
  );
}
