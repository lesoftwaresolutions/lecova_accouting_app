import { Router, type IRouter } from "express";
import healthRouter from "./health";
import accountingRouter from "./accounting";
import meRouter from "./me";
import transactionsRouter from "./transactions";
import invoicesRouter from "./invoices";
import mileageRouter from "./mileage";
import platformRouter from "./platform";
import reportsRouter from "./reports";
import documentsRouter from "./documents";
import importsRouter from "./imports";
import assistantRouter from "./assistant";
import { requireUser } from "../middlewares/auth";

const router: IRouter = Router();

// Public
router.use(healthRouter);

// Everything below requires a verified, invited user.
router.use(requireUser);
router.use(meRouter);
router.use(transactionsRouter);
router.use(invoicesRouter);
router.use(mileageRouter);
router.use(platformRouter);
router.use(reportsRouter);
router.use(documentsRouter);
router.use(importsRouter);
router.use(assistantRouter);
router.use(accountingRouter);

export default router;
