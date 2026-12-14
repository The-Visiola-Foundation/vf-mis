import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable } from 'rxjs';
import { map, tap } from 'rxjs/operators';
import { AuditService } from '../audit/audit.service';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY, Public } from '../auth/decorators/public.decorator';

@Injectable()
export class ViewMonitoringInterceptor implements NestInterceptor {
  constructor(
    private readonly auditService: AuditService,
    private readonly reflector: Reflector,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<any>> {
    const request = context.switchToHttp().getRequest();
    const user = request.user;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // Skip monitoring for public routes
    if (isPublic) {
      return next.handle();
    }

    const entityType = request.params.entityType || request.body.entityType || null;
    const entityId = request.params.entityId || request.body.entityId || null;

    return next.handle().pipe(
      tap(async () => {
        // Only log GET views (not POST/PATCH/DELETE which are tracked elsewhere)
        if (request.method === 'GET') {
          await this.auditService.log({
            action: 'VIEW',
            entityType: entityType || 'UNKNOWN',
            entityId: entityId || null,
            userId: user?.id || null,
            details: {
              path: request.path,
              method: request.method,
              query: request.query,
            },
          });
        }
      }),
    );
  }
}