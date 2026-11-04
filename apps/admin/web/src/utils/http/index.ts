import Axios, {
  type AxiosInstance,
  type AxiosRequestConfig,
  type CustomParamsSerializer
} from 'axios';
import type {
  PureHttpError,
  RequestMethods,
  PureHttpResponse,
  PureHttpRequestConfig
} from './types.d';
import { stringify } from 'qs';
import { ElMessage } from 'element-plus';
import { getToken, formatToken, removeToken } from '@/utils/auth';

// 相关配置请参考：www.axios-js.com/zh-cn/docs/#axios-request-config-1
const defaultConfig: AxiosRequestConfig = {
  // 管理后台 API 统一走 /api 前缀：开发由 vite proxy 转发，生产由 nginx 反代到 admin-service。
  // 这样 SPA 路由（/admin/...）与 API 路径不会在刷新时互相抢占。
  baseURL: (import.meta.env.VITE_API_BASE as string) || '/api',
  // 请求超时时间
  timeout: 10000,
  headers: {
    Accept: 'application/json, text/plain, */*',
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest'
  },
  // 数组格式参数序列化（https://github.com/axios/axios/issues/5142）
  paramsSerializer: {
    serialize: stringify as unknown as CustomParamsSerializer
  }
};

/**
 * admin-service 的 ResponseInterceptor 对所有 HTTP 响应统一包裹为
 * `{ code: 1000, msg, data }`；管理后台各接口的类型与视图都按裸 data 消费，
 * 因此在这里一次性解包，避免每个调用点重复写 `res.data.data`。
 * 非 1000 的业务错误由 HttpExceptionFilter 转成非 2xx，走 axios error 分支，不在此处理。
 */
function unwrapEnvelope<T>(body: T): T {
  if (
    body &&
    typeof body === 'object' &&
    (body as { code?: number }).code === 1000 &&
    'data' in (body as Record<string, unknown>)
  ) {
    return (body as unknown as { data: T }).data;
  }
  return body;
}

let unauthorizedHandling = false;

function handleUnauthorized(): void {
  if (unauthorizedHandling) return;
  unauthorizedHandling = true;
  removeToken();
  ElMessage.error('登录已失效，请重新登录');
  window.location.replace('/login');
  window.setTimeout(() => {
    unauthorizedHandling = false;
  }, 1000);
}

class PureHttp {
  constructor() {
    this.httpInterceptorsRequest();
    this.httpInterceptorsResponse();
  }

  /** 初始化配置对象 */
  private static initConfig: PureHttpRequestConfig = {};

  /** 保存当前`Axios`实例对象 */
  private static axiosInstance: AxiosInstance = Axios.create(defaultConfig);

  /** 请求拦截 */
  private httpInterceptorsRequest(): void {
    PureHttp.axiosInstance.interceptors.request.use(
      async (config: PureHttpRequestConfig): Promise<any> => {
        // 优先判断post/get等方法是否传入回调，否则执行初始化设置等回调
        if (typeof config.beforeRequestCallback === 'function') {
          config.beforeRequestCallback(config);
          return config;
        }
        if (PureHttp.initConfig.beforeRequestCallback) {
          PureHttp.initConfig.beforeRequestCallback(config);
          return config;
        }
        /** 管理后台使用 7 天单 JWT（无 refresh-token 流程），token 过期直接提示重新登录 */
        const whiteList = ['/admin/login'];
        if (whiteList.some(url => config.url.endsWith(url))) {
          return config;
        }
        return new Promise(resolve => {
          const data = getToken();
          if (data && data.accessToken) {
            config.headers['Authorization'] = formatToken(data.accessToken);
          }
          resolve(config);
        });
      },
      error => {
        return Promise.reject(error);
      }
    );
  }

  /** 响应拦截 */
  private httpInterceptorsResponse(): void {
    const instance = PureHttp.axiosInstance;
    instance.interceptors.response.use(
      (response: PureHttpResponse) => {
        const $config = response.config;
        // 优先判断post/get等方法是否传入回调，否则执行初始化设置等回调
        if (typeof $config.beforeResponseCallback === 'function') {
          $config.beforeResponseCallback(response);
          return unwrapEnvelope(response.data);
        }
        if (PureHttp.initConfig.beforeResponseCallback) {
          PureHttp.initConfig.beforeResponseCallback(response);
          return unwrapEnvelope(response.data);
        }
        return unwrapEnvelope(response.data);
      },
      (error: PureHttpError) => {
        const $error = error;
        $error.isCancelRequest = Axios.isCancel($error);
        const status = $error.response?.status;
        const url = String($error.config?.url ?? '');
        if (status === 401 && !url.endsWith('/admin/login')) {
          handleUnauthorized();
        }
        return Promise.reject($error);
      }
    );
  }

  /** 通用请求工具函数 */
  public request<T>(
    method: RequestMethods,
    url: string,
    param?: AxiosRequestConfig,
    axiosConfig?: PureHttpRequestConfig
  ): Promise<T> {
    const config = {
      method,
      url,
      ...param,
      ...axiosConfig
    } as PureHttpRequestConfig;

    // 单独处理自定义请求/响应回调
    return new Promise((resolve, reject) => {
      PureHttp.axiosInstance
        .request(config)
        .then((response: undefined) => {
          resolve(response);
        })
        .catch(error => {
          reject(error);
        });
    });
  }

  /** 单独抽离的`post`工具函数 */
  public post<T, P>(
    url: string,
    params?: AxiosRequestConfig<P>,
    config?: PureHttpRequestConfig
  ): Promise<T> {
    return this.request<T>('post', url, params, config);
  }

  /** 单独抽离的`get`工具函数 */
  public get<T, P>(
    url: string,
    params?: AxiosRequestConfig<P>,
    config?: PureHttpRequestConfig
  ): Promise<T> {
    return this.request<T>('get', url, params, config);
  }
}

export const http = new PureHttp();
