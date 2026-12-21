import { apiAgility, apiIdentity } from "@/api";

import { BaseResponse } from "../../api/baseResponse";
import { baseResponseAdapter } from "../../api/baseResponseAdapter";

import { authAdapter } from "./authAdapter";
import { authApi } from "./authAPI";
import { AuthCredentials, AuthRequest, ChangePasswordRequest, ChangePasswordResponse, FirstAccessPasswordRequest, FirstAccessPasswordResponse, ForgotPasswordRequest, ForgotPasswordResponse } from "./authType";

async function signIn(request: AuthRequest): Promise<BaseResponse<AuthCredentials>> {
    const response = await authApi.login(request)
    const authType = authAdapter.toAuthResponse(response.result!)
    return baseResponseAdapter.toBaseResponse(response, authType) as BaseResponse<AuthCredentials>
}

async function refreshToken(refreshToken: string, companyId?: string): Promise<AuthCredentials> {
    const response = await authApi.refreshToken(refreshToken, companyId)

    if (!response.success || !response.result) {
        throw new Error(response.message || 'Token refresh failed')
    }

    return authAdapter.toAuthResponse(response.result)
}

function updateToken(token: string, tenantId?: string) {
    apiAgility.defaults.headers.common.Authorization = `Bearer ${token}`;
    apiIdentity.defaults.headers.common.Authorization = `Bearer ${token}`;
    
    if (tenantId) {
        apiAgility.defaults.headers.common['x-tenant-id'] = tenantId;
        apiIdentity.defaults.headers.common['x-tenant-id'] = tenantId;
    }
}

function removeToken() {
    delete apiAgility.defaults.headers.common.Authorization;
    delete apiIdentity.defaults.headers.common.Authorization;
    delete apiAgility.defaults.headers.common['x-tenant-id'];
    delete apiIdentity.defaults.headers.common['x-tenant-id'];
}

async function changePassword(request: ChangePasswordRequest): Promise<BaseResponse<ChangePasswordResponse>> {
    const response = await authApi.changePassword(request);
    return baseResponseAdapter.toBaseResponse(response, response.result!) as BaseResponse<ChangePasswordResponse>;
}

async function forgotPassword(request: ForgotPasswordRequest): Promise<BaseResponse<ForgotPasswordResponse>> {
    const response = await authApi.forgotPassword(request);
    return baseResponseAdapter.toBaseResponse(response, response.result!) as BaseResponse<ForgotPasswordResponse>;
}

async function firstAccessPassword(request: FirstAccessPasswordRequest): Promise<BaseResponse<FirstAccessPasswordResponse>> {
    const response = await authApi.firstAccessPassword(request);
    return baseResponseAdapter.toBaseResponse(response, response.result!) as BaseResponse<FirstAccessPasswordResponse>;
}

export const authService = {
    signIn,
    updateToken,
    removeToken,
    refreshToken,
    changePassword,
    forgotPassword,
    firstAccessPassword,

}