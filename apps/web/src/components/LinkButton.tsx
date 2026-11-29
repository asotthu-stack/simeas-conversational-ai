import type { PropsWithChildren } from "react";
import { NavLink, type NavLinkProps } from "react-router-dom";
import buttonStyles from "./Button.module.css";

type ButtonVariant = "primary" | "secondary" | "ghost";
type ButtonSize = "sm" | "md" | "lg";

interface LinkButtonProps extends NavLinkProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

/** Navigierender Link im Erscheinungsbild von Button (für CTAs zu Unterseiten). */
export function LinkButton({
  variant = "primary",
  size = "md",
  className,
  children,
  ...rest
}: PropsWithChildren<LinkButtonProps>) {
  const classes = [buttonStyles.button, buttonStyles[variant], buttonStyles[size], className]
    .filter(Boolean)
    .join(" ");
  return (
    <NavLink className={classes} {...rest}>
      {children}
    </NavLink>
  );
}
