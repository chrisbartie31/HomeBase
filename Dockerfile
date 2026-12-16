FROM node:24-alpine AS client
WORKDIR /client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS server
WORKDIR /src
COPY server/HomeBase.Api/HomeBase.Api.csproj HomeBase.Api/
RUN dotnet restore HomeBase.Api/HomeBase.Api.csproj
COPY server/HomeBase.Api/ HomeBase.Api/
RUN dotnet publish HomeBase.Api/HomeBase.Api.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=server /app ./
COPY --from=client /client/dist ./wwwroot
ENV ASPNETCORE_HTTP_PORTS=8080
EXPOSE 8080
USER $APP_UID
ENTRYPOINT ["dotnet", "HomeBase.Api.dll"]
