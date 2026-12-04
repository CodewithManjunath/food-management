import { createRemoteJWKSet, jwtVerify } from "jose";
import type { NextFunction, Request, Response } from "express";
import type { Prisma } from "@prisma/client";
import { config } from "../config.js";
import { prisma } from "../db.js";

type ApplicationUser = Prisma.UserGetPayload<{ include: { organisation: true } }>;

declare global {
  namespace Express {
    interface Request {
      identity?: { subject: string; email: string };
      appUser?: ApplicationUser;
    }
  }
}

let remoteKeys: ReturnType<typeof createRemoteJWKSet> | undefined;

function getRemoteKeys() {
  const jwksUrl = config.AUTH_JWKS_URL ||
    (config.SUPABASE_URL ? `${config.SUPABASE_URL}/auth/v1/.well-known/jwks.json` : "");
  if (!jwksUrl) throw Object.assign(new Error("Authentication is not configured"), { status: 503 });
  remoteKeys ??= createRemoteJWKSet(new URL(jwksUrl));
  return remoteKeys;
}

export async function requireIdentity(req: Request, res: Response, next: NextFunction) {
  try {
    const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return res.status(401).json({ error: "Authentication required" });

    const issuer = config.SUPABASE_URL ? `${config.SUPABASE_URL}/auth/v1` : undefined;
    const { payload } = await jwtVerify(token, getRemoteKeys(), {
      audience: config.AUTH_AUDIENCE,
      ...(issuer ? { issuer } : {}),
    });
    if (typeof payload.sub !== "string" || typeof payload.email !== "string") {
      return res.status(401).json({ error: "Invalid authentication token" });
    }
    req.identity = { subject: payload.sub, email: payload.email.toLowerCase() };
    return next();
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 503) return res.status(503).json({ error: "Authentication is not configured" });
    return res.status(401).json({ error: "Invalid or expired authentication token" });
  }
}

export async function loadAppUser(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.identity) return res.status(401).json({ error: "Authentication required" });
    const user = await prisma.user.findUnique({
      where: { authSubject: req.identity.subject },
      include: { organisation: true },
    });
    if (!user || user.status === "DELETED") {
      return res.status(404).json({ error: "Complete profile setup to continue" });
    }
    if (user.status === "SUSPENDED") return res.status(403).json({ error: "Account is suspended" });
    req.appUser = user;
    return next();
  } catch (error) {
    return next(error);
  }
}
