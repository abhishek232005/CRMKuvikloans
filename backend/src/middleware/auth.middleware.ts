import type { RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { getAuthUser } from "../services/auth.service";
import { AppError } from "./error-handler";
export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const header = req.get("authorization");
    if (!header?.startsWith("Bearer "))
      throw new AppError(401, "Authentication required");
    const payload = jwt.verify(header.slice(7), env.JWT_ACCESS_SECRET) as {
      sub: string;
    };
    req.auth = await getAuthUser(payload.sub);
    next();
  } catch (error) {
    next(
      error instanceof AppError
        ? error
        : new AppError(401, "Authentication required"),
    );
  }
};
export const requirePermission =
  (...permissions: string[]): RequestHandler =>
  (req, _res, next) => {
    if (
      !req.auth ||
      !permissions.every((permission) =>
        req.auth!.permissions.includes(permission),
      )
    )
      return next(
        new AppError(403, "You do not have permission to perform this action"),
      );
    next();
  };

export const requireAnyPermission =
  (...permissions: string[]): RequestHandler =>
  (req, _res, next) => {
    if (!req.auth || !permissions.some(permission => req.auth!.permissions.includes(permission))) {
      return next(new AppError(403, 'You do not have permission to perform this action'));
    }
    next();
  };

/** Blocks employee accounts from modules reserved for admin workflows. */
export const denyEmployee: RequestHandler = (req, _res, next) => {
  if (req.auth?.roles.includes("sales_executive") && !req.auth.roles.includes("super_admin"))
    return next(new AppError(403, "This module is not available to employees"));
  next();
};

export const requireSuperAdmin: RequestHandler = (req, _res, next) => {
  if (!req.auth?.roles.some(role => ['super_admin', 'master_admin'].includes(role))) return next(new AppError(403, 'Admin access is required'));
  next();
};

