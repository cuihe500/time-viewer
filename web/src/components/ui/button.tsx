import { Slot } from "@radix-ui/react-slot";
import { type VariantProps, cva } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--tv-radius-control)] text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--tv-primary)] disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
  {
    variants: {
      variant: {
        primary: "bg-[var(--tv-primary)] text-[var(--tv-primary-fg)] hover:opacity-92",
        subtle:
          "bg-[var(--tv-surface-subtle)] text-[var(--tv-text)] hover:bg-[var(--tv-surface-hover)]",
        ghost: "text-[var(--tv-text-muted)] hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)]",
        outline:
          "border border-[var(--tv-border)] bg-[var(--tv-surface)] text-[var(--tv-text)] hover:bg-[var(--tv-surface-subtle)]",
        danger:
          "bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-700 dark:hover:bg-rose-600",
      },
      size: {
        sm: "h-8 px-3 text-xs",
        md: "h-9 px-3.5 text-sm",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "subtle",
      size: "md",
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
