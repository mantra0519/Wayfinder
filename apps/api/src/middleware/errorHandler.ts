import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { currentContext, type Logger } from "@wayfinder/observability";
import { ApiError, type ErrorBody } from "../errors.ts";

export const notFound: RequestHandler = (req, _res, next) => {
  next(new ApiError("not_found", `No route for ${req.method} ${req.path}`));
};

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error, _req, res, _next) => {
    const requestId = currentContext()?.requestId;
    let apiError: ApiError;
    if (error instanceof ApiError) {
      apiError = error;
    } else if (error instanceof ZodError) {
      apiError = new ApiError(
        "validation_failed",
        "The request did not match the expected shape.",
        error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      );
    } else if (error?.type === "entity.parse.failed") {
      apiError = new ApiError("validation_failed", "The request body is not valid JSON.");
    } else {
      logger.error({ err: { name: error?.name, message: String(error?.message ?? error) } }, "unhandled error");
      apiError = new ApiError("internal", "Something went wrong on our side. Please try again.");
    }
    const body: ErrorBody = {
      error: {
        code: apiError.code,
        message: apiError.message,
        ...(requestId ? { requestId } : {}),
        ...(apiError.details === undefined ? {} : { details: apiError.details }),
      },
    };
    res.status(apiError.status).json(body);
  };
}
