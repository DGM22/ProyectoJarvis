import { Body, Controller, Get, Put } from '@nestjs/common';
import type { AuthUser } from '../auth/auth.service';
import { CurrentUser, OwnerOnly } from '../auth/auth.decorators';
import { VisitorRulesService, type VisitorRule } from './visitor-rules.service';

/** Excepciones de visitantes: las ve cualquiera con sesión, las cambia el dueño. */
@Controller('settings/visitor-rules')
export class VisitorRulesController {
  constructor(private readonly rules: VisitorRulesService) {}

  @Get()
  list(): Promise<VisitorRule[]> {
    return this.rules.list();
  }

  /** Reemplaza la lista completa (la web manda todas las reglas). */
  @OwnerOnly()
  @Put()
  replace(
    @Body() body: unknown,
    @CurrentUser() user: AuthUser,
  ): Promise<VisitorRule[]> {
    return this.rules.replace(body, user.personId);
  }
}
