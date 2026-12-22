import { Body, Controller, Get, Headers, HttpCode, Post, Query } from '@nestjs/common';
import { appContract } from '@pos/contracts';
import { requireAdminSession, RequestHeaders } from '../common/request-session';
import { type Parsed, ZodValidationPipe } from '../validation/zod-validation.pipe';
import { GstService } from './gst.service';

@Controller()
export class GstController {
  constructor(private readonly gst: GstService) {}

  @Get('/gst/gstins')
  gstins(@Headers() headers: RequestHeaders) {
    requireAdminSession(headers);
    return this.gst.listGstins();
  }

  @Get('/gst/filings')
  filings(
    @Query(new ZodValidationPipe(appContract.gst.filings.query)) query: Parsed<typeof appContract.gst.filings.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.listFilings(query.gstin);
  }

  @Post('/gst/filings')
  markFiled(
    @Body(new ZodValidationPipe(appContract.gst.markFiled.body)) body: Parsed<typeof appContract.gst.markFiled.body>,
    @Headers() headers: RequestHeaders
  ) {
    return this.gst.markFiled(requireAdminSession(headers), body.gstin, body.from, body.to, body.returnType);
  }

  @Post('/gst/filings/unmark')
  @HttpCode(200)
  unmarkFiled(
    @Body(new ZodValidationPipe(appContract.gst.unmarkFiled.body)) body: Parsed<typeof appContract.gst.unmarkFiled.body>,
    @Headers() headers: RequestHeaders
  ) {
    return this.gst.unmarkFiled(requireAdminSession(headers), body.gstin, body.period, body.returnType);
  }

  @Get('/gst/gstr1')
  gstr1(
    @Query(new ZodValidationPipe(appContract.gst.gstr1.query)) query: Parsed<typeof appContract.gst.gstr1.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.gstr1(query.gstin, query.from, query.to);
  }

  @Get('/gst/iff')
  iff(
    @Query(new ZodValidationPipe(appContract.gst.iff.query)) query: Parsed<typeof appContract.gst.iff.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.iff(query.gstin, query.month);
  }

  @Get('/gst/gstr3b')
  gstr3b(
    @Query(new ZodValidationPipe(appContract.gst.gstr3b.query)) query: Parsed<typeof appContract.gst.gstr3b.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.gstr3b(query.gstin, query.from, query.to);
  }

  @Get('/gst/cmp08')
  cmp08(
    @Query(new ZodValidationPipe(appContract.gst.cmp08.query)) query: Parsed<typeof appContract.gst.cmp08.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.cmp08(query.gstin, query.from, query.to);
  }

  @Get('/gst/gstr9')
  gstr9(
    @Query(new ZodValidationPipe(appContract.gst.gstr9.query)) query: Parsed<typeof appContract.gst.gstr9.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.gstr9(query.gstin, query.fy);
  }

  @Get('/gst/gstr4')
  gstr4(
    @Query(new ZodValidationPipe(appContract.gst.gstr4.query)) query: Parsed<typeof appContract.gst.gstr4.query>,
    @Headers() headers: RequestHeaders
  ) {
    requireAdminSession(headers);
    return this.gst.gstr4(query.gstin, query.fy);
  }
}
