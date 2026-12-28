import type { User } from '@dotpane/db';
import {
  CreatePaneRequestSchema,
  ExportPanesRequestSchema,
  FrameQuerySchema,
  PanesFileSchema,
  PutBindingsRequestSchema,
  PutDraftRequestSchema,
  PutWriteHostsRequestSchema,
  UpdatePaneRequestSchema,
} from '@dotpane/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type * as z from 'zod';

import { CurrentUser, IdPipe, VersionNumberPipe } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { PanesService } from './panes.service.ts';

@Controller('v1/panes')
export class PanesController {
  readonly #panes: PanesService;

  constructor(@Inject(PanesService) panes: PanesService) {
    this.#panes = panes;
  }

  @Get()
  list(@CurrentUser() user: User) {
    return this.#panes.list(user);
  }

  /** OQ-116. Declared before the routes with an id. */
  @Get('places')
  places(@CurrentUser() user: User) {
    return this.#panes.places(user);
  }

  @Post()
  create(
    @CurrentUser() user: User,
    @Body(new ZodPipe(CreatePaneRequestSchema)) body: z.infer<typeof CreatePaneRequestSchema>,
  ) {
    return this.#panes.create(user, body);
  }

  /** FR-04.10 (Max): one file with the chosen panes. 200: it creates nothing. */
  @Post('export')
  @HttpCode(200)
  exportPanes(
    @CurrentUser() user: User,
    @Body(new ZodPipe(ExportPanesRequestSchema)) body: z.infer<typeof ExportPanesRequestSchema>,
  ) {
    return this.#panes.exportPanes(user, body.paneIds);
  }

  /** FR-04.10 (Max): the body is an export file; every pane in it is added, or none. */
  @Post('import')
  importPanes(
    @CurrentUser() user: User,
    @Body(new ZodPipe(PanesFileSchema)) body: z.infer<typeof PanesFileSchema>,
  ) {
    return this.#panes.importPanes(user, body);
  }

  /** `?frame=1` adds what the preview's frame may load (SEC-32). */
  @Get(':id')
  get(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Query(new ZodPipe(FrameQuerySchema)) query: z.infer<typeof FrameQuerySchema>,
  ) {
    return query.frame === '1' ? this.#panes.frameDetail(user, id) : this.#panes.detail(user, id);
  }

  @Patch(':id')
  rename(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(UpdatePaneRequestSchema)) body: z.infer<typeof UpdatePaneRequestSchema>,
  ) {
    return this.#panes.rename(user, id, body.name);
  }

  @Put(':id/draft')
  saveDraft(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(PutDraftRequestSchema)) body: z.infer<typeof PutDraftRequestSchema>,
  ) {
    return this.#panes.saveDraft(user, id, body);
  }

  /** LR-64: where a pane someone else wrote may change things; it only reads elsewhere. */
  @Get(':id/write-hosts')
  writeHosts(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    return this.#panes.writeHosts(user, id);
  }

  @Put(':id/write-hosts')
  setWriteHosts(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(PutWriteHostsRequestSchema))
    body: z.infer<typeof PutWriteHostsRequestSchema>,
  ) {
    return this.#panes.setWriteHosts(user, id, body.hosts);
  }

  /** LR-51: the buyer keeps a Marketplace copy Dotpane removed; it runs again. */
  @Post(':id/keep')
  @HttpCode(204)
  async keep(@CurrentUser() user: User, @Param('id', IdPipe) id: string): Promise<void> {
    await this.#panes.keep(user, id);
  }

  /** 201 with a new version; 200 when the draft equals the latest version (OQ-27). */
  @Post(':id/versions')
  async saveVersion(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const result = await this.#panes.saveVersion(user, id);
    void reply.status(result.created ? 201 : 200);
    return result;
  }

  @Get(':id/versions/:number')
  version(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Param('number', VersionNumberPipe) number: number,
  ) {
    return this.#panes.version(user, id, number);
  }

  @Put(':id/preview-bindings')
  previewBindings(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(PutBindingsRequestSchema)) body: z.infer<typeof PutBindingsRequestSchema>,
  ) {
    return this.#panes.setPreviewBindings(user, id, body.slots);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() user: User, @Param('id', IdPipe) id: string): Promise<void> {
    await this.#panes.remove(user, id);
  }
}
