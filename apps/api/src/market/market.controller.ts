import type { User } from '@dotpane/db';
import {
  AddFreeRequestSchema,
  CreateKeysRequestSchema,
  CreateListingRequestSchema,
  type ListingPictureKind,
  ListingPictureKindSchema,
  MarketQuerySchema,
  PublishListingRequestSchema,
  PutListingPictureRequestSchema,
  RedeemCheckRequestSchema,
  RedeemRequestSchema,
  ReportListingRequestSchema,
  SaveSellerProfileRequestSchema,
  UpdateCopyRequestSchema,
  UpdateListingRequestSchema,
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
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import * as z from 'zod';

import { Public } from '../auth/public.ts';
import { CurrentUser, IdPipe, notFound } from '../http/params.ts';
import { ZodPipe } from '../http/zod-pipe.ts';
import { MarketService } from './market.service.ts';
import { StudioService } from './studio.service.ts';

const HandleSchema = z.string().trim().min(1).max(40);

/**
 * SEC-33: a picture someone uploaded goes out as the kind of image its bytes are and nothing
 * else: the type fixed, no sniffing, and no script or frame even when opened as a page.
 */
function sendPicture(
  request: FastifyRequest,
  reply: FastifyReply,
  kind: ListingPictureKind,
  picture: { mime: 'image/png' | 'image/webp'; bytes: Buffer; sha256: string },
  cacheControl: string,
): void {
  const etag = `"${picture.sha256}"`;
  void reply
    .header('content-type', picture.mime)
    .header('x-content-type-options', 'nosniff')
    .header('content-security-policy', "default-src 'none'; sandbox")
    .header('cross-origin-resource-policy', 'same-origin')
    .header(
      'content-disposition',
      `inline; filename="${kind}.${picture.mime === 'image/png' ? 'png' : 'webp'}"`,
    )
    .header('cache-control', cacheControl)
    .header('etag', etag);
  if (request.headers['if-none-match'] === etag) void reply.code(304).send();
  else void reply.send(picture.bytes);
}
const KeyListingQuerySchema = z.strictObject({ listingId: z.uuid().optional() });

/** FR-15: the Marketplace as anyone sees it, signed in or not; never a pane's code (SEC-26). */
@Public()
@Controller('v1/market')
export class MarketPublicController {
  readonly #market: MarketService;

  constructor(@Inject(MarketService) market: MarketService) {
    this.#market = market;
  }

  @Get('listings')
  async browse(
    @Query(new ZodPipe(MarketQuerySchema)) query: z.infer<typeof MarketQuerySchema>,
    @Req() request: FastifyRequest,
  ) {
    await this.#market.publicRead(request.clientIp);
    return this.#market.browse(query);
  }

  @Get('listings/:id')
  async listing(@Param('id', IdPipe) id: string, @Req() request: FastifyRequest) {
    await this.#market.publicRead(request.clientIp);
    return this.#market.listing(id);
  }

  /** FR-15.10: which listings have pictures. Declared apart from the listings' own answers. */
  @Get('pictures')
  async pictures(@Req() request: FastifyRequest) {
    await this.#market.publicRead(request.clientIp);
    return this.#market.pictures();
  }

  /** A picture of a published listing's approved version, for anyone (SEC-26, SEC-33). */
  @Get('listings/:id/pictures/:kind')
  async picture(
    @Param('id', IdPipe) id: string,
    @Param('kind', new ZodPipe(ListingPictureKindSchema)) kind: ListingPictureKind,
    @Query('v') v: unknown,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    await this.#market.pictureRead(request.clientIp);
    const picture = await this.#market.picture(id, kind);
    // Asked for by its version, the address never shows another picture: a browser may keep it a day.
    const pinned = v === String(picture.version);
    sendPicture(request, reply, kind, picture, `public, max-age=${pinned ? '86400' : '300'}`);
  }

  @Get('sellers/:handle')
  async seller(
    @Param('handle', new ZodPipe(HandleSchema)) handle: string,
    @Req() request: FastifyRequest,
  ) {
    await this.#market.publicRead(request.clientIp);
    return this.#market.seller(handle);
  }
}

/** FR-15.4–15.8: buying, signed in. */
@Controller('v1/market')
export class MarketController {
  readonly #market: MarketService;

  constructor(@Inject(MarketService) market: MarketService) {
    this.#market = market;
  }

  @Post('listings/:id/add')
  @HttpCode(201)
  addFree(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(AddFreeRequestSchema)) body: z.infer<typeof AddFreeRequestSchema>,
    @Req() request: FastifyRequest,
  ) {
    return this.#market.addFree(user, id, body.acceptLicense, request.clientIp);
  }

  @Post('redeem/check')
  @HttpCode(200)
  check(
    @CurrentUser() user: User,
    @Body(new ZodPipe(RedeemCheckRequestSchema)) body: z.infer<typeof RedeemCheckRequestSchema>,
    @Req() request: FastifyRequest,
  ) {
    return this.#market.check(user, request.clientIp, body.key, body.listingId);
  }

  @Post('redeem')
  @HttpCode(201)
  redeem(
    @CurrentUser() user: User,
    @Body(new ZodPipe(RedeemRequestSchema)) body: z.infer<typeof RedeemRequestSchema>,
    @Req() request: FastifyRequest,
  ) {
    return this.#market.redeem(user, request.clientIp, body.key, body.listingId);
  }

  @Post('listings/:id/report')
  @HttpCode(204)
  async report(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(ReportListingRequestSchema)) body: z.infer<typeof ReportListingRequestSchema>,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.#market.report(user, id, body.reason, request.clientIp);
  }

  /** LR-50: what the newer version adds, for the dialog to show before the update. */
  @Get('copies/:id/update')
  updateOffer(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    return this.#market.updateOffer(user, id);
  }

  @Post('copies/:id/update')
  @HttpCode(200)
  update(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(UpdateCopyRequestSchema.optional())) body: { version?: number } | undefined,
  ) {
    return this.#market.updateCopy(user, id, body?.version);
  }
}

/** FR-15.1–15.3, 15.5, 15.9: the Seller studio (Ultra). Scoped to the seller (SEC-11). */
@Controller('v1/studio')
export class StudioController {
  readonly #studio: StudioService;

  constructor(@Inject(StudioService) studio: StudioService) {
    this.#studio = studio;
  }

  @Get('profile')
  async profile(@CurrentUser() user: User) {
    return { profile: await this.#studio.profile(user) };
  }

  @Put('profile')
  saveProfile(
    @CurrentUser() user: User,
    @Body(new ZodPipe(SaveSellerProfileRequestSchema))
    body: z.infer<typeof SaveSellerProfileRequestSchema>,
  ) {
    return this.#studio.saveProfile(user, body);
  }

  @Get('listings')
  listings(@CurrentUser() user: User) {
    return this.#studio.listings(user);
  }

  @Post('listings')
  @HttpCode(201)
  create(
    @CurrentUser() user: User,
    @Body(new ZodPipe(CreateListingRequestSchema)) body: z.infer<typeof CreateListingRequestSchema>,
  ) {
    return this.#studio.create(user, body);
  }

  @Patch('listings/:id')
  update(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(UpdateListingRequestSchema)) body: z.infer<typeof UpdateListingRequestSchema>,
  ) {
    return this.#studio.update(user, id, body);
  }

  @Delete('listings/:id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.#studio.remove(user, id, request.clientIp);
  }

  /** FR-15.10: the seller's pictures of their newest version, in review or live. */
  @Get('listings/:id/pictures')
  async pictures(@CurrentUser() user: User, @Param('id', IdPipe) id: string) {
    const pictures = await this.#studio.pictures(user, id);
    return {
      version: pictures[0]?.version ?? null,
      pictures: pictures.map((p) => ({ kind: p.kind, width: p.width, height: p.height })),
    };
  }

  @Get('listings/:id/pictures/:kind')
  async picture(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Param('kind', new ZodPipe(ListingPictureKindSchema)) kind: ListingPictureKind,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const picture = (await this.#studio.pictures(user, id)).find((p) => p.kind === kind);
    if (picture === undefined) throw notFound();
    // The seller's own, and it may still change: never kept by anything shared.
    sendPicture(request, reply, kind, picture, 'private, no-cache');
  }

  @Put('listings/:id/pictures/:kind')
  setPicture(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Param('kind', new ZodPipe(ListingPictureKindSchema)) kind: ListingPictureKind,
    @Body(new ZodPipe(PutListingPictureRequestSchema))
    body: z.infer<typeof PutListingPictureRequestSchema>,
  ) {
    return this.#studio.setPicture(user, id, kind, body.data);
  }

  @Post('listings/:id/publish')
  publish(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Body(new ZodPipe(PublishListingRequestSchema))
    body: z.infer<typeof PublishListingRequestSchema>,
    @Req() request: FastifyRequest,
  ) {
    return this.#studio.publish(user, id, body.notes, request.clientIp);
  }

  @Get('keys')
  keys(
    @CurrentUser() user: User,
    @Query(new ZodPipe(KeyListingQuerySchema)) query: z.infer<typeof KeyListingQuerySchema>,
  ) {
    return this.#studio.keys(user, query.listingId);
  }

  @Post('keys')
  @HttpCode(201)
  createKeys(
    @CurrentUser() user: User,
    @Body(new ZodPipe(CreateKeysRequestSchema)) body: z.infer<typeof CreateKeysRequestSchema>,
    @Req() request: FastifyRequest,
  ) {
    return this.#studio.createKeys(user, body, request.clientIp);
  }

  @Post('keys/:id/revoke')
  @HttpCode(204)
  async revoke(
    @CurrentUser() user: User,
    @Param('id', IdPipe) id: string,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    await this.#studio.revokeKey(user, id, request.clientIp);
  }

  @Get('stats')
  stats(@CurrentUser() user: User) {
    return this.#studio.stats(user);
  }

  /** OQ-116: each listing against its pane. An answer of its own. */
  @Get('sources')
  sources(@CurrentUser() user: User) {
    return this.#studio.sources(user);
  }
}
